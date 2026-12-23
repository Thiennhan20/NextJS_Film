/**
 * Shared dark-cinema tonal badges for user initials avatars.
 * Zero purple/violet/indigo hues; legible contrast with warm chalk ink.
 */
export const AVATAR_TONES = [
  'bg-[#2C2416] text-[#E5B84B] border border-[#E5B84B]/25',
  'bg-[#182430] text-[#93C5FD] border border-[#60A5FA]/25',
  'bg-[#172821] text-[#6EE7B7] border border-[#4CC38A]/25',
  'bg-[#2B1D1B] text-[#FCA5A5] border border-[#E5484D]/25',
  'bg-[#242428] text-[#D4D2CC] border border-white/15',
  'bg-[#282218] text-[#FCD34D] border border-[#F59E0B]/25',
] as const;

export function getAvatarToneClass(seed: string): string {
  const safe = String(seed || 'guest');
  let hash = 0;
  for (let i = 0; i < safe.length; i += 1) {
    hash = safe.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

