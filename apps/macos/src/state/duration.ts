export function duration(seconds: number) {
  const whole = Math.floor(seconds);
  if (!whole) return seconds > 0 ? '<1s' : '0s';
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remainder = whole % 60;
  return [hours && hours + 'h', minutes && minutes + 'm', remainder && remainder + 's']
    .filter(Boolean)
    .join(' ');
}
