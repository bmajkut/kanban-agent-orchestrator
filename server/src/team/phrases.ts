// KAO's own sentences on GitHub, in the language of the agent's text next to them (Polish or English).
const PL = /(?<![\p{L}])(się|nie|jest|że|na|dla|oraz|przez|które|został|została|lub|ale|jak|po|od|gdy|już|tylko)(?![\p{L}])/giu;
const EN = /(?<![\p{L}])(the|is|are|and|of|for|not|with|this|that|was|be|it|an|in|when|only)(?![\p{L}])/giu;
const PL_LETTERS = /\p{L}*[ąćęłńśźż]\p{L}*/giu;
const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;
export const isPolish = (text: string) => count(text, PL) + count(text, PL_LETTERS) > count(text, EN);

const en = {
  needsApproval: (breaking: boolean) => `This is a large${breaking ? " or breaking" : ""} change, so it needs the owner's approval. To request it, confirm in a comment and describe how it should be done.`,
  notConfirmed: "Verification did not confirm the bug.",
  notReproduced: "The bug could not be reproduced.",
  reopen: "If the problem still occurs, reopen this issue and add details.",
  notPlanned: "Not planned for now.",
  similar: (n: number) => `Similar issue: #${n}.`,
  needed: "What is needed:",
  reassess: "A new comment from the owner will trigger another assessment.",
  changes: "Changes:",
  verification: "Verification",
  changesRequested: "changes requested",
  noBlocking: "no blocking findings",
  blocking: "Blocking",
  suggestion: "Suggestion",
  checked: "Checked:",
  remarks: (open: number, settled: number) => `Remarks: ${open} open, ${settled} resolved in this review. Each one has its own thread.`,
  fixedIn: (sha: string) => `Fixed in ${sha}`,
  declined: "Not changing",
  accepted: "Accepted",
  stillOpen: "Still open",
  noRemarks: "no remarks",
  version: "Version:",
  reportedBy: (agent: string) => `Reported by the ${agent} agent.`,
  foundOnStaging: (v: string) => `Found on staging in version ${v}.`,
  deliveredIn: (v: string, pr: number | null) => `Delivered in version **${v}** (PR #${pr}) and confirmed on staging.`,
  delivered: (pr: number | null) => `Delivered in PR #${pr}.`,
};
const pl: typeof en = {
  needsApproval: (breaking) => `To duża zmiana${breaking ? " lub zmiana łamiąca zgodność" : ""}, więc potrzebna jest zgoda właściciela. Aby ją zlecić, potwierdź w komentarzu i opisz oczekiwany sposób realizacji.`,
  notConfirmed: "Weryfikacja nie potwierdziła błędu.",
  notReproduced: "Nie udało się odtworzyć błędu.",
  reopen: "Jeśli problem nadal występuje, otwórz to issue ponownie i dopisz szczegóły.",
  notPlanned: "Na razie nie trafia do realizacji.",
  similar: (n) => `Podobne zgłoszenie: #${n}.`,
  needed: "Czego potrzeba:",
  reassess: "Nowy komentarz właściciela uruchomi ponowną ocenę.",
  changes: "Poprawki:",
  verification: "Weryfikacja",
  changesRequested: "wymaga poprawek",
  noBlocking: "bez uwag blokujących",
  blocking: "Blokujące",
  suggestion: "Sugestia",
  checked: "Sprawdzone:",
  remarks: (open, settled) => `Uwagi: otwarte ${open}, zamknięte w tym review ${settled}. Każda ma osobny wątek.`,
  fixedIn: (sha) => `Poprawione w ${sha}`,
  declined: "Bez zmian",
  accepted: "Przyjęte",
  stillOpen: "Nadal otwarte",
  noRemarks: "bez uwag",
  version: "Wersja:",
  reportedBy: (agent) => `Zgłoszone przez agenta ${agent}.`,
  foundOnStaging: (v) => `Wykryte na stagingu w wersji ${v}.`,
  deliveredIn: (v, pr) => `Dostarczone w wersji **${v}** (PR #${pr}) i potwierdzone na stagingu.`,
  delivered: (pr) => `Dostarczone w PR #${pr}.`,
};
export const phrases = (near: string) => (isPolish(near) ? pl : en);
