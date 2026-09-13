const avatarPalette: [string, string][] = [
  ["#DCEEFF", "#155BC1"], ["#DCFCE7", "#167A3F"], ["#F3E8FF", "#7928CA"], ["#FFE8D3", "#B64A10"],
  ["#FFE3E8", "#B4234B"], ["#D7F7F9", "#087A91"], ["#FEF3C7", "#9A6700"], ["#E4E8FF", "#4545B5"],
];

export function getAvatarPalette(index: number): [string, string] {
  return avatarPalette[index % avatarPalette.length];
}

export function getInitials(name: string): string {
  const pieces = name.replace(/[^a-zA-Z ]/g, " ").trim().split(/\s+/).filter(Boolean);
  return `${pieces[0]?.[0] ?? "A"}${pieces.at(-1)?.[0] ?? "U"}`.toUpperCase();
}