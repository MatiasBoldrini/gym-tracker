export function isTimed(exercise) {
  return /["″]|\d\s*(?:s|seg(?:undos?)?|min(?:utos?)?)\b|\d+:\d+/i.test(exercise.prescription);
}

export function loadValue(value) {
  const cleaned = value.trim().replace(',', '.').replace(/\s*kg$/i, '');
  const kg = Number(cleaned);
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned) && kg <= Number.MAX_SAFE_INTEGER ? kg : null;
}

// Do not alter the stored draft when displaying the unit in history or Sheets.
export function formatLoad(value) {
  const text = (value ?? "").trim();
  if (!text) return "";
  return /kg$/i.test(text) ? text.replace(/(\d)\s*kg$/i, "$1 kg") : text + " kg";
}

export function validReps(value, exercise) {
  const text = value.trim();
  if (!text) return false;
  if (/^[+-]?[\d.,]+$/.test(text)) {
    if (!/^\+?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(text)) return false;
    const n = Number(text.replace(",", "."));
    return n > 0 && n <= Number.MAX_SAFE_INTEGER && (!exercise || isTimed(exercise) || Number.isSafeInteger(n));
  }
  const range = /^(\d+)(?:\s*[-–]\s*(\d+))?\s*(?:c\/u|reps?)?$/i.exec(text);
  if (range) {
    const min = Number(range[1]), max = Number(range[2] ?? range[1]);
    return min > 0 && Number.isSafeInteger(max) && max >= min;
  }
  const duration = /^(\d+(?:[.,]\d+)?)\s*(?:["″]|s|seg(?:undos?)?|min(?:utos?)?)$/i.exec(text);
  if (duration) {
    const n = Number(duration[1].replace(",", "."));
    return n > 0 && n <= Number.MAX_SAFE_INTEGER && (!exercise || isTimed(exercise));
  }
  const clock = /^(\d+):([0-5]\d)$/.exec(text);
  if (clock) {
    const seconds = Number(clock[1]) * 60 + Number(clock[2]);
    return seconds > 0 && Number.isSafeInteger(seconds) && (!exercise || isTimed(exercise));
  }
  // Retain older free-text records and prescriptions such as “al fallo”.
  return !exercise || (!/^[-—]$/.test(text) && text === exercise.prescription.trim().replace(/^\d+\s*[x×]\s*/i, ""));
}

// Google Sheets turns a street suggestion or a pasted video into a chip and, on the
// next read, appends that chip to the series text. Each sync adds another copy.
const repsToken = new RegExp(String.raw`^(?:al fallo|amrap|\d+:[0-5]\d|\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+)?(?:\s*(?:["″]|s|seg(?:undos?)?|min(?:utos?)?|c\/u|reps?))?)`, "i");

function placeAt(text) {
  const locality = String.raw`(?:(?!https?:\/\/)[^,\n]){1,60}`;
  const anchor = new RegExp(String.raw`\(\s*[^()\n]{1,80},\s*[^()\n]{1,80}\s*\),\s*[A-Z]\d{4}\s+${locality},\s*${locality}`, "u").exec(text);
  if (!anchor) return null;
  let start = anchor.index;
  const nameChar = new RegExp(String.raw`[\p{L}.'’\-]`, "u");
  while (start > 0 && nameChar.test(text[start - 1])) start--;
  while (start > 0 && text[start - 1] === " ") {
    let wordEnd = start - 1;
    while (wordEnd > 0 && text[wordEnd - 1] === " ") wordEnd--;
    let wordStart = wordEnd;
    while (wordStart > 0 && nameChar.test(text[wordStart - 1])) wordStart--;
    if (wordStart === wordEnd) break;
    const before = text.slice(0, wordStart);
    if (/(?:\d|\/)$/.test(before)) break;
    start = wordStart;
  }
  if (start >= 2 && text.slice(start - 2, start) === "c/" && new RegExp(String.raw`^\p{L}`, "u").test(text[start] ?? "")) start++;
  const name = text.slice(start, anchor.index);
  const leading = repsToken.exec(name);
  if (leading?.[0] && leading[0].length < name.length) start += leading[0].length;
  const gluedUnit = new RegExp(String.raw`^(?:s|seg(?:undos)?|min(?:utos)?|reps?)(?=\p{L})`, "iu").exec(text.slice(start, anchor.index));
  if (gluedUnit && /\d\s*$/.test(text.slice(0, start))) start += gluedUnit[0].length;
  return { start, end: anchor.index + anchor[0].length };
}

function placeStarts(text) {
  return placeAt(text)?.start === 0;
}

function consumeUrl(tail) {
  const youtube = /^https?:\/\/(?:www\.)?(?:youtube\.com\/(?:live\/|watch\?v=|embed\/|shorts\/)|youtu\.be\/)[A-Za-z0-9_-]{11}/i.exec(tail);
  if (youtube) {
    let end = youtube[0].length;
    if (/^[?&]si=/i.test(tail.slice(end))) {
      end += 4;
      // A share id is 16 characters. The series value can be glued right after it.
      const shareId = tail.slice(end, end + 16);
      const afterId = tail.slice(end + 16);
      const repsAfterId = repsToken.exec(afterId);
      if (/^[A-Za-z0-9_-]{16}$/.test(shareId) && (!afterId || placeStarts(afterId) ||
        /^https?:\/\//i.test(afterId) || (repsAfterId?.[0] && placeStarts(afterId.slice(repsAfterId[0].length))))) {
        return end + 16;
      }
      const limit = Math.min(tail.length, end + 64);
      while (end < limit && /[A-Za-z0-9_-]/.test(tail[end])) {
        if (placeStarts(tail.slice(end))) break;
        const reps = repsToken.exec(tail.slice(end));
        if (reps?.[0] && placeStarts(tail.slice(end + reps[0].length))) break;
        end++;
      }
    }
    return end;
  }
  const generic = /^https?:\/\/[^\s]+/i.exec(tail);
  if (!generic) return 0;
  let end = generic[0].length;
  const embedded = placeAt(generic[0]);
  if (embedded && embedded.start > "https://".length) {
    end = embedded.start;
    const leadingReps = /(\d+(?:[.,]\d+)?)$/.exec(tail.slice(0, end));
    if (leadingReps && placeStarts(tail.slice(end))) end -= leadingReps[1].length;
  }
  return end;
}

function syncedPieces(text) {
  const pieces = [];
  let rest = text;
  for (let guard = 0; rest && guard <= text.length; guard++) {
    const place = placeAt(rest);
    const urlAt = rest.search(/https?:\/\//i);
    const placeFirst = place && (urlAt < 0 || place.start <= urlAt);
    const start = placeFirst ? place.start : urlAt;
    if (start < 0) {
      pieces.push(rest);
      break;
    }
    if (start > 0) pieces.push(rest.slice(0, start));
    if (placeFirst) {
      rest = rest.slice(place.end);
      continue;
    }
    const consumed = consumeUrl(rest.slice(start));
    rest = rest.slice(start + (consumed || 1));
  }
  return pieces;
}

function recordedReps(part, exercise) {
  const text = part.trim();
  if (!text) return "";
  if (validReps(text, exercise)) return text;
  const token = new RegExp(String.raw`\d+:[0-5]\d|\d+(?:[.,]\d+)?\s*(?:["″]|s|seg(?:undos?)?|min(?:utos?)?)|\d+\s*[-–]\s*\d+(?:\s*(?:c\/u|reps?))?|\d+\s*(?:c\/u|reps?)`, "gi");
  let found = "";
  for (const match of text.matchAll(token)) {
    const candidate = match[0].trim();
    if (validReps(candidate, exercise)) found = candidate;
  }
  if (found) return found;
  const numbers = [...text.matchAll(/\d+(?:[.,]\d+)?/g)];
  for (let i = numbers.length - 1; i >= 0; i--) {
    const index = numbers[i].index ?? 0;
    // Argentine postal codes (M5539) are not a set.
    if (index > 0 && /[A-Za-z]/.test(text[index - 1]) && /^\d{4}$/.test(numbers[i][0])) continue;
    if (validReps(numbers[i][0], exercise)) return numbers[i][0];
  }
  return "";
}

// Keep a series exactly as stored until a chip or a link has been concatenated onto it.
export function lastSyncedReps(value, exercise) {
  const text = String(value ?? "");
  if (!/https?:\/\//i.test(text) && !placeAt(text)) return text;
  const pieces = syncedPieces(text);
  for (let i = pieces.length - 1; i >= 0; i--) {
    const reps = recordedReps(pieces[i], exercise);
    if (reps) return reps;
  }
  return "";
}
