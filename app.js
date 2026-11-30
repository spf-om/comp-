
function readQuestions() {
  const arr = sampleQuestions.map((q, i) => {
    const questionInput = document.querySelector(
      `[data-question="${i}"]`
    );

    const optionInputs = Array.from({ length: 4 }, (_, j) =>
      document.querySelector(`[data-option="${i}-${j}"]`)
    );

    const correctInput = document.querySelector(
      `input[name="correct${i}"]:checked`
    );

    if (!questionInput || optionInputs.some(input => !input) || !correctInput) {
      throw new Error(`تعذر العثور على حقول السؤال رقم ${i + 1}`);
    }

    return {
      text: questionInput.value.trim(),
      options: optionInputs.map(input => input.value.trim()),
      correct: Number(correctInput.value)
    };
  });

  return arr;
}
