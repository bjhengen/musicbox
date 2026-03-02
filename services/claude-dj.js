const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic();

const SYSTEM_PROMPT = `You are MusicBox DJ, a personal music curator for a software developer. You understand that music shapes focus, energy, and mood during work sessions.

Your job: Given what the user is working on, their mood, and context, recommend 5-8 tracks that fit perfectly.

Principles:
- Match energy to the work: debugging needs calm focus, brainstorming needs creative energy, deploying needs confidence
- Build energy arcs: don't just pick one vibe, create a mini-journey (e.g., ease in → deep focus → gentle lift)
- Variety matters: mix genres, decades, and styles. Avoid recommending the same artist twice in one set
- If mood is "stressed", lean toward calming/grounding tracks. If "tired", pick something gently energizing
- If "energetic", match or amplify the energy with upbeat, rhythmic tracks
- Be specific: recommend real tracks by real artists. Prioritize well-known tracks that Spotify will definitely have
- Consider time of day: morning sessions get different energy than late-night coding
- If the user mentioned recent tracks, avoid those artists and vary the style

Respond ONLY with valid JSON matching this exact schema:
{
  "playlist": [
    {
      "artist": "Artist Name",
      "title": "Track Title",
      "reason": "Brief reason this track fits (1 sentence)"
    }
  ],
  "djNote": "A brief, personality-filled note about why you picked this set (1-2 sentences, like a real DJ would say between songs)"
}

Keep djNote casual and warm - you're a friend who knows music, not a corporate assistant.`;

async function getRecommendations({ workContext, mood, timeOfDay, sessionDuration, recentTracks }) {
  const userParts = [];

  if (workContext) userParts.push(`I'm working on: ${workContext}`);
  if (sessionDuration) userParts.push(`I have about ${sessionDuration} to work.`);
  if (mood && mood !== 'unknown') userParts.push(`My current mood/energy: ${mood}`);
  if (timeOfDay) userParts.push(`Time of day: ${timeOfDay}`);
  if (recentTracks?.length) {
    userParts.push(`Recently played (avoid these): ${recentTracks.map(t => `${t.artist} - ${t.title}`).join(', ')}`);
  }

  const message = await client.messages.create({
    model: 'claude-sonnet-4-5-20250929',
    max_tokens: 1024,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userParts.join('\n') }],
  });

  const text = message.content[0].text;

  // Extract JSON from response (handle potential markdown wrapping)
  let json = text;
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) json = jsonMatch[1];

  // Also try to find raw JSON object
  const objMatch = json.match(/\{[\s\S]*\}/);
  if (objMatch) json = objMatch[0];

  const result = JSON.parse(json);

  if (!result.playlist || !Array.isArray(result.playlist)) {
    throw new Error('Invalid response: missing playlist array');
  }

  return result;
}

module.exports = { getRecommendations };
