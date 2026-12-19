export type ShortcutInput = {
  key: string;
  control: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
};

export function parseLocalShortcut(value: string): ShortcutInput | null {
  const parts = value.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean);
  const key = parts.pop();
  if (!key || !/^(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4]))$/i.test(key)) return null;
  const modifiers = new Set(parts);
  if (modifiers.size !== parts.length || parts.some((part) => !['control', 'ctrl', 'commandorcontrol', 'shift', 'alt'].includes(part))) return null;
  const control = modifiers.has('control') || modifiers.has('ctrl') || modifiers.has('commandorcontrol');
  const shift = modifiers.has('shift');
  const alt = modifiers.has('alt');
  if (!control) return null;
  return { key, control, shift, alt, meta: false };
}

export function matchesLocalShortcut(binding: ShortcutInput, input: ShortcutInput): boolean {
  return binding.key === input.key.toLowerCase()
    && binding.control === input.control && binding.shift === input.shift
    && binding.alt === input.alt && binding.meta === input.meta;
}
