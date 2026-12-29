export type StopType = 'BUS' | 'TRAMVAY';
export type DayType = 'weekday' | 'saturday' | 'sunday';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface StopLineSummary {
  code: string;
  name: string;
  type: StopType;
  direction?: number;
}

export interface Stop {
  code: string;
  type: StopType;
  name: string;
  lat: number;
  lng: number;
  distanceM?: number;
  walkSec?: number;
  lines?: StopLineSummary[];
}

export interface ApproachingVehicle {
  lineCode: string;
  lineName: string;
  lineDirection: number;
  stopType: StopType;
  firstStop: string;
  lastStop: string;
  minutes: number;
  distanceKm: number;
  plate: string;
  vehicleNumber: string;
  isLive: boolean;
  dataType: 'LIVE' | 'SCHEDULED';
  scheduledTime?: string;
}

export interface NearbyStopBoard {
  stop: Stop;
  arrivals: ApproachingVehicle[];
  lines: StopLineSummary[];
}

export interface LiveVehicle {
  vehicleNumber: string;
  plate: string;
  lat: number;
  lng: number;
  course: number;
  speed: number;
  currentStopIndex: number;
  currentStopName: string;
  nextStopIndex: number;
  nextStopName: string;
  distanceToNextStopKm: number;
  distanceToLastStopKm: number;
  minutesToNextStop: number;
  minutesToLastStop: number;
  stopsToLastStop: number;
  hasLeftCurrentStop: boolean;
  isEstimatedPosition: boolean;
}

export interface SchedulePlan {
  weekday: string[];
  saturday: string[];
  sunday: string[];
}

export interface LineSummary {
  code: string;
  type: StopType;
  name: string;
  dir1Label: string;
  dir2Label: string;
  stopCountDir1: number;
  stopCountDir2: number;
  announcementCount: number;
  nextDepartureInMin?: number | null;
  nextDepartureHHMM?: string | null;
  activeVehiclesCount?: number;
}

export interface LineStopEntry {
  seq: number;
  code: string;
  type: StopType;
  name: string;
  lat: number;
  lng: number;
  cumDistM: number;
  estOffsetSec: number;
  liveEtaMin?: number | null;
}

export interface Announcement {
  id: string;
  title: string;
  date: string;
  url: string;
  category: 'duyuru' | 'haber';
  affectedLines: string[];
  summary: string;
}

export interface LineDetail {
  code: string;
  type: StopType;
  name: string;
  direction: 1 | 2;
  directionLabel: string;
  otherDirectionLabel: string;
  stops: LineStopEntry[];
  coordinates: GeoPoint[];
  vehicles: LiveVehicle[];
  schedulePlan: SchedulePlan;
  nextDepartures: {
    todayDayType: DayType;
    upcoming: string[];
    firstDeparture: string | null;
    lastDeparture: string | null;
    minutesUntilLast: number | null;
    nextDepartureInMin?: number | null;
  };
  announcements: Announcement[];
  fetchedAt: string;
}

export type RoutePreference =
  | 'fastest'
  | 'fewest_transfers'
  | 'least_walking'
  | 'rail_preferred'
  | 'winter_safe'
  | 'accessible';

export type WalkPace = 'slow' | 'normal' | 'fast';
export type FareProfile = 'tam' | 'ogrenci' | 'ogretmen' | 'temassiz';

export interface RouteEndpoint {
  lat: number;
  lng: number;
  name?: string;
  stopCode?: string;
  stopType?: StopType;
}

export interface RoutePlanRequest {
  from: RouteEndpoint;
  to: RouteEndpoint;
  timeMode?: 'now' | 'departAt' | 'arriveBy';
  timeHHMM?: string;
  dayType?: DayType;
  preference?: RoutePreference;
  walkPace?: WalkPace;
  fareProfile?: FareProfile;
  maxWalkMeters?: number;
  maxTransfers?: number;
}

export interface TransferConnectionDetail {
  previousMode: 'TRAMVAY' | 'BUS';
  previousLineCode: string;
  alightedStopName: string;
  alightedAt: string;
  walkMin: number;
  walkM: number;
  arrivedAtStopAt: string;
  waitMin: number;
  boardAt: string;
  isLive: boolean;
  backupAt?: string | null;
  backupExtraMin?: number;
  risk: 'tight' | 'comfortable';
}

export interface RouteLeg {
  mode: 'WALK' | 'TRAMVAY' | 'BUS';
  durationSec: number;
  distanceM: number;
  startTime: string;
  endTime: string;
  from: {
    name: string;
    lat: number;
    lng: number;
    stopCode?: string;
    stopType?: StopType;
  };
  to: {
    name: string;
    lat: number;
    lng: number;
    stopCode?: string;
    stopType?: StopType;
  };
  lineCode?: string;
  lineName?: string;
  direction?: 1 | 2;
  headsign?: string;
  isLive?: boolean;
  waitSec?: number;
  vehiclePlate?: string;
  nextDepartureAfter?: string | null;
  transferSlackSec?: number;
  transferRisk?: 'tight' | 'comfortable';
  backupDepartureAfter?: string | null;
  transferInfo?: TransferConnectionDetail;
  intermediateStops?: Array<{
    code: string;
    name: string;
    lat: number;
    lng: number;
    estTime: string;
  }>;
  geometry: GeoPoint[];
  geometrySource: 'osrm' | 'official_line' | 'straight_estimate';
  walkSteps?: Array<{ instruction: string; distanceM: number }>;
}

export interface FareBreakdown {
  profile: FareProfile;
  isEarlyTariff: boolean;
  boardings: number;
  transfers: number;
  totalTry: number;
  breakdownText: string;
  effectiveDate: string;
  sourceNote: string;
}

export interface CommuteTimingBreakdown {
  /** Exact HH:MM to step out the door (accounts for OSRM walk-to-stop + boarding cushion) */
  leaveHomeAt: string;
  /** Minutes from now until leaving home (populated when timeMode === 'now') */
  leaveInMinutes?: number;
  /** True OSRM walk to first transit stop (0 if already at the stop) */
  walkToStopMin: number;
  walkToStopM: number;
  /** First transit stop name and boarding time */
  firstStopName?: string;
  firstBoardAt?: string;
  /** Safety/wait minutes at the first stop before boarding */
  firstStopWaitMin: number;
  /** Total time spent inside buses/trams */
  inVehicleMin: number;
  /** Total wait time across transfers */
  transferWaitMin: number;
  /** True OSRM walk from last stop to final destination */
  walkToDestMin: number;
  walkToDestM: number;
  /** Exact arrival HH:MM at destination */
  arriveAt: string;
  /** True door-to-door trip duration in minutes (arriveAt - leaveHomeAt) */
  doorToDoorMin: number;
  /** User's arriveBy target HH:MM when timeMode === 'arriveBy' */
  targetArriveBy?: string;
  /** Positive = arrives X min before deadline; negative = arrives X min after deadline */
  earlyByMin?: number;
}

export interface RouteItinerary {
  id: string;
  tag: string;
  startTime: string;
  endTime: string;
  durationSec: number;
  walkDistanceM: number;
  walkDurationSec: number;
  transferCount: number;
  hasLiveData: boolean;
  lastServiceWarning?: string;
  campusRingHint?: string;
  leaveInMin?: number;
  timing?: CommuteTimingBreakdown;
  fare: FareBreakdown;
  legs: RouteLeg[];
}

export interface DepartureWindowSlot {
  departHHMM: string;
  arriveHHMM: string;
  durationMin: number;
  transferCount: number;
  primaryLines: string[];
  isOptimal: boolean;
}

export interface DepartureWindowResponse {
  slots: DepartureWindowSlot[];
  bestSlotIndex: number;
  dayType: DayType;
}

export interface ErciyesFacultyItem {
  id: string;
  name: string;
  shortName: string;
  lat: number;
  lng: number;
  stopCode: string;
  stopName: string;
  keyLines: string[];
}

export interface KayseriCulturalLandmark {
  id: string;
  name: string;
  shortName: string;
  era: string;
  category: 'camii' | 'kale' | 'medrese' | 'kumbet' | 'dag' | 'meydan' | 'carsi' | 'konak' | 'antik';
  lat: number;
  lng: number;
  elevationM?: number;
  nearestStop: string;
  keyLines: string[];
  story: string;
}

export interface NearestRadarStop {
  stop: Stop;
  walkMin: number;
  arrivals: ApproachingVehicle[];
  lines: StopLineSummary[];
}

export interface NearestRadarPayload {
  lat: number;
  lng: number;
  fetchedAt: string;
  clockHHMMSS: string;
  nearestTram: NearestRadarStop | null;
  nearestBus: NearestRadarStop | null;
}

export interface ConstraintConflictResult {
  hasConflict: boolean;
  engine: 'titan_mus' | 'ts_mus';
  conflictingLabels: string[];
  explanation: string;
  suggestions: Array<{
    label: string;
    relaxedParams: Partial<RoutePlanRequest>;
  }>;
}

export interface RoutePlanResponse {
  itineraries: RouteItinerary[];
  conflict?: ConstraintConflictResult;
  dayType: DayType;
  queriedAt: string;
  syncReady: {
    trams: boolean;
    busLinesCount: number;
    stopsCount: number;
  };
}

export interface MultiStopItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  earliestTime?: string; // HH:MM
  latestTime?: string;   // HH:MM
  stayMinutes?: number;
}

export interface MultiStopRequest {
  start: { lat: number; lng: number; name: string };
  stops: MultiStopItem[];
  returnToStart?: boolean;
  startTime?: string; // HH:MM
  preference?: RoutePreference;
  walkPace?: WalkPace;
  fareProfile?: FareProfile;
}

export interface MultiStopResponse {
  engine: 'titan_maxpb' | 'ts_exact';
  feasible: boolean;
  totalDurationSec: number;
  totalWalkM: number;
  totalFareTry: number;
  orderedStops: Array<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    arrivalTime: string;
    departureTime: string;
    stayMinutes: number;
    earliestTime?: string;
    latestTime?: string;
    windowMet: boolean;
  }>;
  segments: Array<{
    fromName: string;
    toName: string;
    itinerary: RouteItinerary | null;
  }>;
  conflict?: ConstraintConflictResult;
  solveTimeMs: number;
}

export interface CityServicePoint {
  id: string;
  category: 'parking' | 'pharmacy' | 'ticket';
  name: string;
  address: string;
  lat: number;
  lng: number;
  primaryInfo: string;
  secondaryInfo: string;
  phone: string;
  available: number | null;
  capacity: number | null;
  isActive: boolean;
}

export interface Kart38Point {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  isKiosk: boolean;
  distanceM?: number;
}

export interface OfficialFaresPayload {
  effectiveDate: string;
  singleRideSourceNote: string;
  singleRides: {
    tam: number;
    ogrenci: number;
    ogretmen: number;
    temassiz: number;
    earlyTam: number;
    earlyOgrenci: number;
    earlyOgretmen: number;
    transferTam: number;
    transferOgrenci: number;
    transferWindowMinutes: number;
    earlyWindow: string;
  };
  subscriptions: Array<{
    name: string;
    rides: number;
    priceTry: number;
    cardFeeTry: number;
    profile: 'tam' | 'ogrenci';
  }>;
  cards: Array<{
    name: string;
    cardFeeTry: number;
    vizeFeeTry: number | null;
    notes?: string;
  }>;
  parking: Array<{
    category: string;
    detail: string;
    price: string;
  }>;
  transferHubs: string[];
  officialLinks: {
    cardsAndFees: string;
    parkingFees: string;
    kaybisInfo: string;
    kart38Online: string;
  };
}

export interface QuickGuideItem {
  id: string;
  title: string;
  subtitle: string;
  category: 'ulasim' | 'saglik' | 'egitim' | 'yasam' | 'kultur' | 'dag';
  lat: number;
  lng: number;
  nearestStopHint: string;
  keyLines: string[];
  notes: string;
}

export interface SearchResultPayload {
  query: string;
  lines: Array<{
    code: string;
    name: string;
    type: StopType;
    direction?: number;
  }>;
  stops: Stop[];
  addresses: Array<{
    id: string;
    title: string;
    displayName: string;
    lat: number;
    lng: number;
    type: string;
  }>;
  guides: QuickGuideItem[];
}

export interface SyncStatus {
  phase: 'idle' | 'trams' | 'stops_and_buses' | 'ready' | 'error';
  tramsReady: boolean;
  stopsCount: number;
  tramLinesCount: number;
  busLinesCount: number;
  kart38Count: number;
  announcementsCount: number;
  footpathsCount: number;
  progressPct: number;
  lastSyncedAt: string | null;
  titanAvailable: boolean;
  message: string;
}

export interface TramCorridorNetwork {
  lines: Array<{
    code: string;
    name: string;
    color: string;
    coordinates: GeoPoint[];
    stops: LineStopEntry[];
    vehicles: LiveVehicle[];
  }>;
}
