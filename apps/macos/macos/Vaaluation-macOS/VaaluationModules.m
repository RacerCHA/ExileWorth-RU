#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (VLSettings, NSObject)

RCT_EXTERN_METHOD(readCatalog : (NSString *)key resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(writeCatalog : (NSString *)key value : (NSString *)value
                  resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getSettings : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setSettings : (NSString *)json
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getOpenAtLogin : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setOpenAtLogin : (BOOL)enabled
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(openLoginItemsSettings : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

@end

@interface RCT_EXTERN_MODULE (VLLog, NSObject)

RCT_EXTERN_METHOD(log : (NSString *)level
                  scope : (NSString *)scope
                  message : (NSString *)message)

RCT_EXTERN_METHOD(getRecent : (nonnull NSNumber *)limit
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(clear : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getLogFilePath : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

@end

@interface RCT_EXTERN_MODULE (VLEvents, RCTEventEmitter)
@end

@interface RCT_EXTERN_MODULE (VLPermissions, NSObject)

RCT_EXTERN_METHOD(getStatus : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(requestAccessibility : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(resetAccessibility : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(restartApp : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(openSystemSettings : (NSString *)pane)

@end

@interface RCT_EXTERN_MODULE (VLHotkeys, NSObject)

RCT_EXTERN_METHOD(applyFromSettings : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getRegistrations : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(captureNextKeyCombo : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(cancelCapture)

@end

@interface RCT_EXTERN_MODULE (VLOverlay, NSObject)

RCT_EXTERN_METHOD(takeScan : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setContentHeight : (nonnull NSNumber *)height)

RCT_EXTERN_METHOD(hide)

RCT_EXTERN_METHOD(beginDrag)
RCT_EXTERN_METHOD(positionForTrades : (nonnull NSNumber *)trades)

RCT_EXTERN_METHOD(setPinned : (nonnull NSNumber *)pinned)

@end

@interface RCT_EXTERN_MODULE (VLTrade, NSObject)
RCT_EXTERN_METHOD(watchNotifications : (BOOL)request resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(notifyWatch : (NSString *)title body : (NSString *)body resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(decodeSearch : (NSString *)token resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(recentCharacters : (NSString *)game resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(homeActivity : (NSString *)game resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(recordDesktopCheck : (NSString *)game)

RCT_EXTERN_METHOD(startWatching : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(stopWatching)

RCT_EXTERN_METHOD(isWatching : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(sendChatCommand : (NSString *)command
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(drainPendingLines : (NSString *)game
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(consumePendingShowTrades : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(loadHistory : (NSString *)game
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(saveHistory : (NSString *)game
                  json : (NSString *)json
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(appendHistory : (NSString *)game
                  json : (NSString *)json
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(clearHistory : (NSString *)game
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

@end

@interface RCT_EXTERN_MODULE (VLClipboard, NSObject)

RCT_EXTERN_METHOD(readText : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(isGameRunning : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(copySteamLaunchOption : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(writeText : (NSString *)text)

RCT_EXTERN_METHOD(triggerGameCopyAndRead : (nonnull NSNumber *)timeoutMs
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

@end

@interface RCT_EXTERN_MODULE (VLUpdates, NSObject)

RCT_EXTERN_METHOD(getStatus : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(checkForUpdates)

RCT_EXTERN_METHOD(installUpdate)

RCT_EXTERN_METHOD(setAutomaticChecks : (BOOL)enabled
                  resolver : (RCTPromiseResolveBlock)resolve
                  rejecter : (RCTPromiseRejectBlock)reject)

@end
