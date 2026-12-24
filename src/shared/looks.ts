/** Characters and suit colours players choose from, stored as an index into these lists. */
export interface Look { character: number; suit: number }

// In the order of CAST in src/client/render.ts.
export const CHARACTERS = ["ฝ่ายไอที", "ฝ่ายบัญชี", "ฝ่ายคลังสินค้า", "หัวหน้า"] as const;
/** At least one per player: nobody in a room shares a suit, so colour tells players apart. */
export const SUITS = [
  { name: "ฟ้า", color: "#4aa8ff" },
  { name: "ส้ม", color: "#ff9a2e" },
  { name: "เขียว", color: "#3fd07f" },
  { name: "ชมพู", color: "#ff6fbe" },
  { name: "แดง", color: "#ff5a4f" },
  { name: "เหลือง", color: "#ffd93b" },
  { name: "ม่วง", color: "#a987ff" },
  { name: "ขาว", color: "#f4f4f8" },
] as const;

export const isIndexOf = (list: readonly unknown[], n: unknown): n is number =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) < list.length;

/** `wanted` if it exists and nobody has it, else the first one that is free. */
export const firstFree = (list: readonly unknown[], wanted: number, taken: readonly number[]) =>
  [wanted, ...list.keys()].find((n) => isIndexOf(list, n) && !taken.includes(n)) ?? 0;
