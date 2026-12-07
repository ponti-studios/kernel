/**
 * Speaker notes for a slide: the prompt it was generated from.
 *
 * The assembled prompt already carries the cleaned guidelines and the style
 * block, so the notes are that prompt alone. Prepending the raw base template
 * would repeat its placeholder scaffolding on every slide.
 */
export function speakerNotes(promptText: string | undefined): string | undefined {
  const text = promptText?.trim();
  return text ? text : undefined;
}
