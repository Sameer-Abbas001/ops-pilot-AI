import { maxQuestions, parseQuestionList, selectUploadedQuestions } from "../lib/question-list";

test("extracts each numbered question and its full prompt in file order", () => {
  expect(parseQuestionList("\uFEFFIncident questions\r\n\r\n4. TLS\r\nWhat should I check?\r\n\r\n2) DNS\r\nHow do I confirm it?")).toEqual([
    { number: "4", text: "TLS\nWhat should I check?" },
    { number: "2", text: "DNS\nHow do I confirm it?" },
  ]);
});

test("handles Markdown headings and keeps numbered details inside each question", () => {
  const questions = parseQuestionList("## Question 1: TLS\n1. Old endpoint\n2. New endpoint\n\n---\n**Question 2** DNS");
  expect(questions).toEqual([
    { number: "1", text: "TLS\n1. Old endpoint\n2. New endpoint" },
    { number: "2", text: "DNS" },
  ]);
  expect(selectUploadedQuestions(questions, "")).toEqual(questions);
  expect(selectUploadedQuestions(questions, "Answer all questions.")).toEqual(questions);
  expect(selectUploadedQuestions(questions, "Answer question 2 in the uploaded file.")).toEqual([questions[1]]);
  expect(() => selectUploadedQuestions(questions, "Answer question 3")).toThrow("Question 3 was not found");
});

test("rejects invalid and oversized question lists before any requests are made", () => {
  expect(() => parseQuestionList("No list here.")).toThrow("numbered questions");
  expect(() => parseQuestionList("Question 1\nQuestion 2\nValid question")).toThrow("Question 1 must contain");
  expect(() => parseQuestionList("1. First\n1. Repeated")).toThrow("appears more than once");
  expect(() => parseQuestionList("1. " + "x".repeat(4001))).toThrow("4,000 characters");
  const oversized = Array.from({ length: maxQuestions + 1 }, (_, index) => (index + 1) + ". A question").join("\n");
  expect(() => parseQuestionList(oversized)).toThrow("up to 30 questions");
});
