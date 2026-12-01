export type AvatarAppearance = {
  skinColor: string;
  hairColor: string;
  shirtColor: string;
  trousersColor: string;
  hairStyle: "none" | "short" | "long" | "ponytail" | "bun" | "spiky" | "bob";
  hatStyle: "none" | "cap" | "beanie" | "wizard";
  glassesStyle: "none" | "round" | "square";
  shoeStyle: "none" | "sneakers" | "boots";
  hatColor: string;
  glassesColor: string;
  shoeColor: string;
};

export const defaultAvatarAppearance: AvatarAppearance = {
  skinColor: "#f3c8a6", hairColor: "#3e2d27", shirtColor: "#4f9b86", trousersColor: "#435875", hairStyle: "short",
  hatStyle: "none", glassesStyle: "none", shoeStyle: "sneakers", hatColor: "#b84d4d", glassesColor: "#302721", shoeColor: "#303a4a",
};
