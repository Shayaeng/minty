// datetime-local contains a device-local wall time, not UTC. Keep this conversion
// at the editor boundary; the API and database continue to use ISO UTC instants.
const pad = (v, width = 2) => String(v).padStart(width, '0');
export function localDateTimeInput(instant) {
    if (!instant) return '';
    const d = new Date(instant);
    if (!Number.isFinite(d.getTime())) return '';
    const seconds = d.getSeconds(), ms = d.getMilliseconds();
    return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
        + (seconds || ms ? `:${pad(seconds)}` : '') + (ms ? `.${pad(ms, 3)}` : '');
}
export function localDateTimeToUtc(value, originalInstant = null) {
    if (!value) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
    if (!match) throw Error('Enter a valid local expiration date and time.');
    const parts = match.slice(1, 7).map(v => Number(v || 0));
    const ms = Number((match[7] || '').padEnd(3, '0'));
    const matches = d => Number.isFinite(d.getTime()) && [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]
        .every((v, i) => v === parts[i]) && d.getMilliseconds() === ms;
    // An unchanged saved time in the repeated DST hour must retain its original
    // offset, including the later occurrence, instead of moving an hour earlier.
    if (originalInstant && matches(new Date(originalInstant))) return new Date(originalInstant).toISOString();
    const d = new Date(value);
    if (!matches(d)) throw Error('That local time does not exist or is invalid. Choose another expiration time.');
    return d.toISOString();
}
export function localTimestamp(instant) {
    if (!instant) return 'No expiration';
    const d = new Date(instant);
    if (!Number.isFinite(d.getTime())) return 'Invalid timestamp';
    return new Intl.DateTimeFormat(undefined, {year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short'}).format(d);
}
