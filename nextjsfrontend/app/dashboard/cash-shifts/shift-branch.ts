// Only a currently selectable branch may appear in an open-shift request.
export function selectedShiftBranch(branches: readonly { id: string }[], preferred: string) {
  return branches.some((branch) => branch.id === preferred) ? preferred : (branches[0]?.id ?? "");
}
