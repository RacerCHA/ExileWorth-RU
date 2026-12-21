export function duration(seconds: number) {
  const whole = Math.floor(seconds);
  if (!whole) return seconds > 0 ? '<1 с' : '0 с';
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remainder = whole % 60;
  return [
    hours && hours + ' ч',
    minutes && minutes + ' мин',
    remainder && remainder + ' с',
  ]
    .filter(Boolean)
    .join(' ');
}
