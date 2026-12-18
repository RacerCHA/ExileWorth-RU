// One reward panel or contrast batch per process. No files, language lookup or idle model.
#include <tesseract/baseapi.h>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <cstring>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

int main(int argc, char** argv) {
    const bool contrast = argc == 2 && std::strcmp(argv[1], "--binary-contrast") == 0;
    if (argc != 1 && !contrast) return 1;
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    uint32_t header[3];
    if (fread(header, sizeof(header), 1, stdin) != 1) return 1;
    const auto [size, width, height] = header;
    if (!size || size > 8 * 1024 * 1024 || !width || width > 4200 ||
        !height || height > 4200 || width * height > (contrast ? 2300000u : 8u * 1024 * 1024)) return 1;

    std::vector<char> model(size);
    std::vector<unsigned char> pixels(width * height);
    if (fread(model.data(), size, 1, stdin) != 1) return 1;
    // Read the whole batch before starting OCR. The host can then run its
    // own blocking checks without stalling the pipe between pages.
    constexpr size_t pages = 5;
    const size_t pageBytes = (pixels.size() + 7) / 8;
    std::vector<unsigned char> masks(contrast ? pages * pageBytes : 0);
    auto& input = contrast ? masks : pixels;
    if (fread(input.data(), input.size(), 1, stdin) != 1) return 1;

    tesseract::TessBaseAPI api;
    if (api.Init(model.data(), size, "eng", tesseract::OEM_LSTM_ONLY,
                 nullptr, 0, nullptr, nullptr, false, nullptr)) return 2;
    if (contrast) {
        // Mask order: 26, 210, 185, 186, 193. NUL separates
        // UTF-8 pages, including empty ones. The reader rejects partial batches.
        api.SetPageSegMode(tesseract::PSM_SPARSE_TEXT);
        for (size_t page = 0; page < pages; ++page) {
            const auto* mask = masks.data() + page * pageBytes;
            for (size_t i = 0; i < pixels.size(); ++i)
                pixels[i] = (mask[i / 8] & (1u << (i % 8))) ? 255 : 0;
            if (!api.SetVariable("invert_threshold", (page == 2 || page == 3) ? "0.7" : "0")) return 2;
            api.SetImage(pixels.data(), width, height, 1, width);
            std::unique_ptr<char[]> text(api.GetUTF8Text());
            if (!text || fputs(text.get(), stdout) < 0 || fputc(0, stdout) == EOF) return 3;
        }
        return 0;
    }
    api.SetPageSegMode(tesseract::PSM_SINGLE_BLOCK);
    api.SetImage(pixels.data(), width, height, 1, width);
    std::unique_ptr<char[]> text(api.GetUTF8Text());
    if (!text) return 3;
    return fputs(text.get(), stdout) < 0 ? 4 : 0;
}
