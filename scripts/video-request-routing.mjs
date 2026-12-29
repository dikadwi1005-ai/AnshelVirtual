// Choose a single bot to handle video requests in groups.
export function videoRequestDivision(divisions) {
  return divisions.includes('video') ? 'video' : 'management';
}
