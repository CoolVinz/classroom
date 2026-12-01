import type { CSSProperties } from "react";
import { defaultAvatarAppearance, type AvatarAppearance } from "./avatar-appearance";
import "./live-activity.css";

export function AvatarSprite({ appearance, label, className = "", style }: {
  appearance?: AvatarAppearance | null; label?: string; className?: string; style?: CSSProperties;
}) {
  const avatar = appearance ?? defaultAvatarAppearance;
  const colors = {
    ...style,
    "--skin": avatar.skinColor, "--hair": avatar.hairColor, "--shirt": avatar.shirtColor, "--legs": avatar.trousersColor,
    "--hat": avatar.hatColor, "--glasses": avatar.glassesColor, "--shoes": avatar.shoeColor,
  } as CSSProperties;
  return <div className={`live-avatar ${className}`} style={colors} aria-hidden={!label || undefined}
    data-hair={avatar.hairStyle} data-hat={avatar.hatStyle} data-glasses={avatar.glassesStyle} data-shoes={avatar.shoeStyle}>
    <i className="live-avatar-tail"/><i className="live-avatar-head"/><i className="live-avatar-hat"/>
    <i className="live-avatar-glasses"/><i className="live-avatar-body"/><i className="live-avatar-legs"/>
    {label && <small>{label}</small>}
  </div>;
}
