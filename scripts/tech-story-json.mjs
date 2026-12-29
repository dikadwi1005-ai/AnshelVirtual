// Structured story responses for the video studio.
const str = { type: 'STRING' };
const bool = { type: 'BOOLEAN' };
const obj = (properties, required = Object.keys(properties)) => ({ type: 'OBJECT', properties, required });
const arr = items => ({ type: 'ARRAY', items });
const fields = names => Object.fromEntries(names.split(' ').map(name => [name, str]));

export const storySchema = obj({
  title: str,
  caption: str,
  cast: arr(obj({
    ...fields('id name gender voiceName hairStyle bodyBuild skinHex outfitHex outfitAccent pantsHex shoeHex hairHex outfitPattern hijabHex capHex'),
    glasses: bool,
    mustache: bool,
  }, ['id', 'name', 'gender', 'voiceName', 'hairStyle', 'bodyBuild', 'skinHex', 'outfitHex'])),
  scenes: arr(obj({
    ...fields('zone mood speakerId voiceSpeaker text shot pose expr prop fx'),
    presentIds: arr(str),
    flash: bool,
  })),
});

export async function requestStoryJson(generate, extractText) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await generate(attempt);
    try {
      const parsed = JSON.parse(extractText(response));
      if (!parsed?.title || !Array.isArray(parsed.cast) || parsed.cast.length < 2 ||
          !Array.isArray(parsed.scenes) || parsed.scenes.length < 6) {
        throw new Error('Struktur cerita tidak lengkap');
      }
      return parsed;
    } catch (error) {
      lastError = error;
      console.warn('[story] Respons JSON tidak valid pada percobaan ' + attempt + '.');
    }
  }
  throw new Error('Gemini tidak menghasilkan JSON cerita yang valid setelah 3 percobaan.', { cause: lastError });
}
