export interface OpenF1Session {
  session_key: number;
  meeting_key: number;
  session_name: string;
  session_type: string;
  date_start: string;
  date_end: string | null;
  circuit_key: number;
  circuit_short_name: string;
  country_key: number;
  country_code: string;
  country_name: string;
  location: string;
  gmt_offset: string | null;
  year: number;
}

export interface OpenF1Driver {
  session_key: number;
  driver_number: number;
  meeting_key: number;
  broadcast_name: string | null;
  full_name: string;
  name_acronym: string;
  team_name: string;
  team_colour: string | null;
  first_name: string | null;
  last_name: string | null;
  headshot_url: string | null;
  country_code: string | null;
}

export interface OpenF1Lap {
  session_key: number;
  driver_number: number;
  lap_number: number;
  date_start: string | null;
  lap_duration: number | null;
  duration_sector_1: number | null;
  duration_sector_2: number | null;
  duration_sector_3: number | null;
  is_pit_out_lap: boolean | null;
  i1_speed: number | null;
  i2_speed: number | null;
  st_speed: number | null;
}

export interface OpenF1Stint {
  session_key: number;
  driver_number: number;
  stint_number: number;
  meeting_key: number;
  lap_start: number | null;
  lap_end: number | null;
  compound: string | null;
  tyre_age_at_start: number | null;
}

export interface OpenF1Pit {
  session_key: number;
  driver_number: number;
  meeting_key: number;
  date: string;
  lap_number: number | null;
  pit_duration: number | null;
  lane_duration: number | null;
  stop_duration: number | null;
}

export interface OpenF1Position {
  session_key: number;
  driver_number: number;
  meeting_key: number;
  date: string;
  position: number;
}

export interface OpenF1StartingGrid {
  session_key: number;
  meeting_key: number;
  driver_number: number;
  position: number;
  lap_duration: number | null;
}

export interface OpenF1Interval {
  session_key: number;
  driver_number: number;
  meeting_key: number;
  date: string;
  gap_to_leader: string | number | null;
  interval: string | number | null;
}

export interface OpenF1Weather {
  session_key: number;
  meeting_key: number;
  date: string;
  air_temperature: number | null;
  humidity: number | null;
  pressure: number | null;
  rainfall: number | null;
  track_temperature: number | null;
  wind_direction: number | null;
  wind_speed: number | null;
}

export interface OpenF1RaceControl {
  session_key: number;
  meeting_key: number;
  date: string;
  category: string | null;
  flag: string | null;
  scope: string | null;
  sector: number | null;
  lap_number: number | null;
  driver_number: number | null;
  qualifying_phase: number | null;
  message: string;
}

export interface OpenF1TeamRadio {
  session_key: number;
  driver_number: number;
  meeting_key: number;
  date: string;
  recording_url: string;
}
