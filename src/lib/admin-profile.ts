// The profile fields an administrator may edit (ESG-OPS-001 5.2). Username and email are not on this list.
export type ProfileFieldKey = "phone" | "skills_other_text" | "services_other_text" | "photo_url";
export const PROFILE_FIELDS: Record<ProfileFieldKey, { label: string; max: number }> = {
  phone: { label: "Phone number", max: 10 },
  skills_other_text: { label: "Other skill text", max: 200 },
  services_other_text: { label: "Other service text", max: 200 },
  photo_url: { label: "Profile photo (remove)", max: 0 },
};
export function profileFieldProblem(field: ProfileFieldKey, value: string, reason: string): string | null {
  if (reason.trim().length < 5) return "Write the reason.";
  if (field === "photo_url") return null;
  const text = value.trim();
  if (field === "phone") return /^\d{10}$/.test(text) || text === "" ? null : "Enter a 10-digit phone number, or leave it empty to remove it.";
  return text.length === 0 ? "Enter the new text." : text.length > 200 ? "Keep it to 200 characters." : null;
}
