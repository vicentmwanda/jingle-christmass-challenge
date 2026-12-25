import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from "obscenity";

const matcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

// Supplementary guard for non-profane harmful/unsuitable themes in a children's workshop
const UNSAFE_TOPICS =
  /\b(weapon|gun|rifle|pistol|shotgun|ammo|bullet|grenade|bomb|explosive|knife|dagger|sword|axe|blood|gore|murder|kill|stab|shoot|suicide|self[- ]?harm|overdose|cocaine|heroin|meth|weed|marijuana|cannabis|alcohol|vodka|whiskey|beer|wine|cigarette|vape|nicotine|nude|naked|porn|sex|nsfw|erotic|fetish|genital|breast|stripper|torture|nazi|hitler|terroris\w*)\b/i;

export function isUnsafe(input) {
  if (typeof input !== "string") return true;
  const text = input.trim();
  if (!text) return true;
  if (matcher.hasMatch(text)) return true;
  if (UNSAFE_TOPICS.test(text)) return true;
  // Also catch spaced-out single-letter evasions like "f u c k" without merging normal words
  const collapsed = text.replace(/\b([a-zA-Z0-9])(?:[\s._-]+[a-zA-Z0-9]){2,}\b/g, (m) =>
    m.replace(/[\s._-]+/g, "")
  );
  if (collapsed !== text) {
    if (matcher.hasMatch(collapsed) || UNSAFE_TOPICS.test(collapsed)) return true;
  }
  return false;
}
