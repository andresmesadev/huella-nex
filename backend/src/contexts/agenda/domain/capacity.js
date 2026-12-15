// Intervals are half-open. A long booking may span several consecutive visits
// without all of them being present at once.
function peakOccupancy(intervals, from = -Infinity, to = Infinity) {
  const changes = [];
  for (const { start, end } of intervals) {
    if (start >= to || end <= from) continue;
    changes.push([Math.max(start, from), 1], [Math.min(end, to), -1]);
  }
  changes.sort(([a, x], [b, y]) => a - b || x - y);
  let peak = 0, active = 0;
  for (const [, delta] of changes) {
    active += delta;
    peak = Math.max(peak, active);
  }
  return peak;
}

function interval(row, defaultMinutes) {
  const start = row.date.getTime();
  const minutes = row.capacityMinutes ?? row.service?.duration ?? defaultMinutes;
  if (!Number.isInteger(minutes) || minutes <= 0) throw new Error('Invalid appointment duration');
  return { start, end: start + minutes * 60000, staffId: row.staffId, bucket: row.availabilityBucket };
}

function hasCrossAreaOverlap(intervals) {
  const ends = new Map();
  for (const { staffId, bucket, start, end } of [...intervals].sort((a, b) => a.start - b.start)) {
    if (!staffId) continue;
    const current = ends.get(staffId);
    if (current && current.end > start && current.bucket !== bucket) return true;
    if (!current || end > current.end) ends.set(staffId, { bucket, end });
  }
  return false;
}

function fits(intervals, start, end, staffId, bucket, policy) {
  const personal = intervals.filter(i => i.staffId === staffId);
  // A professional working in another area cannot be double-booked across areas.
  if (personal.some(i => i.bucket !== bucket && i.start < end && start < i.end)) return false;
  return peakOccupancy(personal, start, end) < (policy.staffLimits[staffId] ?? 1)
    && peakOccupancy(intervals.filter(i => i.bucket === bucket), start, end) < policy.limit;
}

module.exports = { peakOccupancy, interval, fits, hasCrossAreaOverlap };
