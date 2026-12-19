export const maxQuestions = 30;
export const maxListBytes = 128 * 1024;

export type UploadedQuestion = { number: string; text: string };

const heading = /^ {0,3}(?:#{1,6}[ \t]+)?(?:\*\*)?(?:question|scenario)[ \t]+([1-9]\d{0,5})\b(?:\*\*)?[ \t]*(?:[.):–—-][ \t]*)?/gim;
const numbered = /^ {0,3}([1-9]\d{0,5})[.)][ \t]+/gm;
const oneQuestion = /^(?:please\s+)?(?:answer\s+)?(?:question\s+|q)?([1-9]\d{0,5})(?:\s+(?:from|in)\s+(?:the\s+)?(?:(?:uploaded|attached)\s+)?(?:file|document))?[.?!]?$/i;
const allQuestions = /^(?:please\s+)?(?:answer|analyze|review|solve)\s+(?:all\s+|each\s+|every\s+)?(?:the\s+)?(?:questions?|scenarios?)(?:\s+(?:from|in)\s+(?:the\s+)?(?:(?:uploaded|attached)\s+)?(?:file|document))?[.?!]?$/i;

export function parseQuestionList(contents: string): UploadedQuestion[] {
  const text = contents.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  const headings = Array.from(text.matchAll(heading));
  const markers = headings.length ? headings : Array.from(text.matchAll(numbered));

  // One incident can have a numbered checklist. Keep its evidence attached.
  if (!headings.length && markers.length >= 3 && !text.includes("\u0000") &&
      /(?:analy[sz]e|nalyze|review|diagnose) (?:this |the )?(?:production )?incident/i.test(text.slice(0, markers[0].index)) &&
      /(?:incident summary|severity|hypothes)/i.test(text.slice(markers[0].index,markers[2].index))) {
    if (text.length > 4000) throw new Error("An incident must contain up to 4,000 characters.");
    return [{number:"1", text}];
  }

  if (!markers.length || text.includes("\u0000")) {
    throw new Error("Use a UTF-8 text or Markdown file with numbered questions, such as “Question 1” or “1.”");
  }
  if (markers.length > maxQuestions) {
    throw new Error("Use up to 30 questions per file.");
  }

  const seen = new Set<string>();
  return markers.map((marker, index) => {
    const number = marker[1];
    const question = text.slice(marker.index + marker[0].length, markers[index + 1]?.index)
      .trim().replace(/\n[ \t]*---$/, "").trimEnd();
    if (seen.has(number)) throw new Error("Question " + number + " appears more than once.");
    if (!question || question.length > 4000) {
      throw new Error("Question " + number + " must contain 1 to 4,000 characters.");
    }
    seen.add(number);
    return { number, text: question };
  });
}

export function selectUploadedQuestions(questions: UploadedQuestion[], instruction: string) {
  if (!instruction || allQuestions.test(instruction)) return questions;

  const number = oneQuestion.exec(instruction)?.[1];
  if (!number) throw new Error("Leave the message blank for all questions, or type “Answer question 2” with the number you want.");
  const question = questions.find((item) => item.number === number);
  if (!question) throw new Error("Question " + number + " was not found in this file.");
  return [question];
}
