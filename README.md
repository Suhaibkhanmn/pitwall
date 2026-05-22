# Pitwall

Pitwall is a live F1 race explainer. It reads timing, race-control, weather, tyre, pit, radio, and position data, then turns the current race state into short explanations and grounded chat answers.

The core problem is that live race data is dense. A position change, pit stop, yellow flag, or gap change is easy to see, but the reason behind it is not always obvious. Pitwall keeps those signals in one normalized race state and explains the useful part without guessing beyond the data.

## Architecture

```text
Live data source
  -> source adapter
  -> normalized race snapshot
  -> race memory and event detection
  -> hero race read + Race Notes + chat fact pack
  -> optional Gemini wording polish
```

### 1. Source Adapter

The adapter converts upstream race data into Pitwall's internal snapshot shape.

Primary source:

- OpenF1 API

Historical OpenF1 data is free. Real-time OpenF1 data requires a paid subscription.

### 2. Normalized Race Snapshot

Each snapshot contains:

- session state: lap, track status, race name, timestamp
- driver state: order, gaps, tyres, pit stops, starting position
- track state: safety car, VSC, yellow/red flags, rainfall, track temperature
- source notes: race-control messages, radio clues, weather alerts, timing clues
- incidents: contact, spin, damage, penalty, warning, investigation, no further action

### 3. Race Memory

Pitwall keeps context across the race so it can answer questions like:

- where a driver started
- how many places they gained or lost
- whether a pit stop has happened
- what race-control notes involved them
- whether a current move is part of a recovery, traffic problem, or pit cycle

### 4. Hero Race Read

The hero card is not a raw ticker. It publishes one readable explanation at a time.

Timing, notes, and the tower can update every second. The hero card only changes when the publisher decides a new race read is useful enough to show.

### 5. Chat

Chat uses a grounded answer flow:

```text
question
  -> intent classification
  -> fact retrieval from current race state and race memory
  -> deterministic answer
  -> optional Gemini polish
  -> validation before returning
```

Gemini is a wording layer, not the source of truth. If the fact pack does not contain the answer, chat should say what is missing instead of inventing a cause.

## Data Sources

OpenF1 is the main upstream API target.

OpenF1 provides endpoints for:

- car data
- drivers
- intervals
- laps
- location
- overtakes
- pit stops
- position
- race control
- sessions
- session results
- starting grid
- stints
- team radio
- weather

Historical OpenF1 data is free. Real-time OpenF1 data requires a paid subscription.

Team radio still needs transcription if the upstream source only provides audio links. Pitwall can use Gemini for that transcription path when configured.

## Live Integration

Pitwall is designed around OpenF1 live race data. Configure the OpenF1 base URL and use the real-time OpenF1 subscription key/credentials required by your live data setup.

The app normalizes OpenF1 race data into one internal snapshot before passing it to the hero, Race Notes, and chat systems.

## Snapshot Contract

Minimum useful shape:

```json
{
  "session": {
    "sessionKey": 123,
    "meetingKey": 456,
    "sessionName": "Miami Grand Prix",
    "sessionType": "Race",
    "year": 2026,
    "currentLap": 12,
    "totalLaps": 57,
    "trackStatus": "GREEN",
    "timestamp": "2026-05-03T20:15:00.000Z"
  },
  "track": {
    "safetyCar": false,
    "virtualSafetyCar": false,
    "yellowFlag": false,
    "redFlag": false,
    "rainfall": 0,
    "trackTemperature": 38
  },
  "drivers": [
    {
      "driverNumber": 16,
      "fullName": "Charles Leclerc",
      "nameAcronym": "LEC",
      "teamName": "Ferrari",
      "position": 1,
      "startingPosition": 3,
      "compound": "HARD",
      "tyreAge": 5,
      "gapToLeaderSeconds": 0,
      "gapToAheadSeconds": null,
      "pitStops": 1
    }
  ],
  "incidents": [],
  "sourceNotes": []
}
```

More fields improve explanation quality, especially pit-stop history, race-control messages, radio transcripts, weather changes, and car data.

## App Endpoints

```text
GET  /api/live/dashboard
GET  /api/live/status
POST /api/live/chat
GET  /api/live/context
GET  /api/live/moments
POST /api/live/simulation
```

## Environment

Copy `.env.example` to `.env`.

Core variables:

```bash
DATABASE_URL="file:./dev.db"
OPENF1_BASE_URL="https://api.openf1.org/v1"
GEMINI_API_KEY=""
```

Gemini variables are optional. The dashboard and hero logic do not depend on Gemini.

## Development

```bash
npm install
npm run dev
```

Open:

```text
http://localhost:3000
```

Checks:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

## Data Boundaries

Pitwall only explains what the connected sources can support.

Examples:

- If timing confirms a driver lost positions, Pitwall can say they lost positions.
- If race control confirms contact, Pitwall can say contact was noted or reviewed.
- If radio confirms a damaged part, Pitwall can name that part.
- If no source confirms the damaged part, Pitwall should not guess.
