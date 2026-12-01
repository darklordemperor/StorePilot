export function focusFormField(field: HTMLInputElement | HTMLSelectElement | null) {
  if (!field || field.disabled) return;

  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center", inline: "nearest" });
}
