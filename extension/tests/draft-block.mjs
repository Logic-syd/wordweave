// Read the actual wire data independently of the production prompt builder.
// The full block wins when joining sentences would change whitespace or markup.
export function draftBlockText(block) {
  return (
    block.text ?? block.sentences.map((sentence) => sentence.text).join(" ")
  );
}
