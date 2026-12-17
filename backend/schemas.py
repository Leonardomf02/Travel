from pydantic import BaseModel, ConfigDict
from datetime import date, datetime
from typing import Optional, List


# ─── Auth ────────────────────────────────────────────────────


class UserCreate(BaseModel):
    name: str
    email: str
    password: str
    gender: Optional[str] = None  # "m" | "f"


class UserLogin(BaseModel):
    email: str
    password: str


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    created_at: datetime
    is_student: bool = False
    age: Optional[int] = None
    budget_level: Optional[str] = None
    gender: Optional[str] = None


class UserProfileUpdate(BaseModel):
    is_student: Optional[bool] = None
    age: Optional[int] = None
    budget_level: Optional[str] = None  # "low" | "mid" | "high"
    gender: Optional[str] = None  # "m" | "f"


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


# ─── Visited Places ─────────────────────────────────────────


class VisitedPlaceExpenseCreate(BaseModel):
    category: str
    amount: float
    description: Optional[str] = None


class VisitedPlaceExpenseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    category: str
    amount: float
    description: Optional[str] = None


class VisitedSpot(BaseModel):
    name: str
    note: Optional[str] = None


class VisitedPlaceCreate(BaseModel):
    city: str
    country: str
    visit_date: Optional[date] = None
    notes: Optional[str] = None
    rating: Optional[float] = None  # 0–10, passos de 0.5 (nota geral)
    rating_food: Optional[float] = None
    rating_sights: Optional[float] = None
    rating_night: Optional[float] = None
    rating_girls: Optional[float] = None


class VisitedPlaceUpdate(BaseModel):
    city: Optional[str] = None
    country: Optional[str] = None
    visit_date: Optional[date] = None
    notes: Optional[str] = None
    rating: Optional[float] = None
    rating_food: Optional[float] = None
    rating_sights: Optional[float] = None
    rating_night: Optional[float] = None
    rating_girls: Optional[float] = None
    spots: Optional[List[VisitedSpot]] = None


class VisitedPlaceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    city: str
    country: str
    visit_date: Optional[date] = None
    notes: Optional[str] = None
    rating: Optional[float] = None
    rating_food: Optional[float] = None
    rating_sights: Optional[float] = None
    rating_night: Optional[float] = None
    rating_girls: Optional[float] = None
    spots: List[VisitedSpot] = []
    expenses: List[VisitedPlaceExpenseResponse] = []
    total_spent: float = 0.0
    created_at: datetime


class VisitedCountryUpsert(BaseModel):
    rating: Optional[float] = None  # 0–10, passos de 0.5
    notes: Optional[str] = None


class VisitedCountryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    country: str
    rating: Optional[float] = None
    notes: Optional[str] = None
    created_at: datetime


# ─── Trips ───────────────────────────────────────────────────


class TripExpenseCreate(BaseModel):
    category: str
    amount: float
    description: Optional[str] = None


class TripExpenseUpdate(BaseModel):
    category: Optional[str] = None
    amount: Optional[float] = None
    description: Optional[str] = None


class TripExpenseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    category: str
    amount: float
    description: Optional[str] = None
    created_at: datetime


class TripCity(BaseModel):
    """Um sítio da viagem. Nem sempre é uma cidade — pode ser uma região, uma
    ilha ou um país inteiro, como os sítios que vêm do Explorar."""
    city: str                            # nome do sítio
    country: Optional[str] = None        # onde fica (país/zona); vazio = o próprio nome
    kind: Optional[str] = None           # cidade|região|ilha|país|natureza|spot


class TripCreate(BaseModel):
    cities: List[TripCity] = []
    # retrocompat: uma viagem de uma cidade só pode continuar a vir assim
    destination: Optional[str] = None
    country: Optional[str] = None
    date_mode: str = "exact"  # "exact" | "flexible"
    start_date: Optional[date] = None   # obrigatórias em "exact"
    end_date: Optional[date] = None
    approx_days: Optional[int] = None   # obrigatório em "flexible"
    months: List[str] = []              # "YYYY-MM"; obrigatório em "flexible"
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    travelers: int = 1
    notes: Optional[str] = None


class TripUpdate(BaseModel):
    cities: Optional[List[TripCity]] = None
    destination: Optional[str] = None
    country: Optional[str] = None
    date_mode: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    approx_days: Optional[int] = None
    months: Optional[List[str]] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    travelers: Optional[int] = None
    notes: Optional[str] = None


class TripResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    destination: str
    country: str
    cities: List[TripCity] = []
    date_mode: str = "exact"
    approx_days: Optional[int] = None
    months: List[str] = []
    start_date: date
    end_date: date
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    travelers: int = 1
    notes: Optional[str] = None
    expenses: List[TripExpenseResponse] = []
    total_expense: float = 0.0
    created_at: datetime


# ─── Flights ─────────────────────────────────────────────────


class FlightSearchRequest(BaseModel):
    origins: List[str]
    destinations: List[str] = []
    destination_countries: List[str] = []  # nomes de país; vazio = qualquer lado
    departure_days: List[int] = []
    min_nights: int = 2
    max_nights: int = 5
    date_from: date
    date_to: date
    return_by: Optional[date] = None  # limita a data de regresso (modo datas exatas)
    exclude_visited: bool = False  # retrocompat; equivale a visited_filter="country"
    visited_filter: Optional[str] = None  # "off" | "city" | "country" | "both"
    trip_type: str = "roundtrip"  # "oneway" or "roundtrip"
    max_stops: Optional[int] = None  # None = any, 0 = direct only, 1 = max 1 stop, etc.
    include_more_airlines: bool = False  # + easyJet/Vueling/TAP... via Google Flights (mais lento)


class FlightResult(BaseModel):
    origin_code: str
    origin_city: str
    destination_code: str
    destination_city: str
    destination_country: str
    outbound_date: str
    return_date: str
    nights: int
    outbound_airline: str
    return_airline: str
    outbound_departure_time: str
    outbound_arrival_time: str
    return_departure_time: str
    return_arrival_time: str
    price: float
    booking_url: str = ""
    outbound_booking_url: str = ""
    return_booking_url: str = ""
    mixed_airlines: bool = False
    outbound_stops: int = 0
    return_stops: int = 0
    duration: str = ""
    transport_type: str = "flight"
    direction: str = "outbound"


# ─── Saved flights ───────────────────────────────────────────


class SavedFlightBase(BaseModel):
    fingerprint: str
    source: Optional[str] = None  # "flights" | "deals"
    origin_code: str
    origin_city: Optional[str] = ""
    destination_code: str
    destination_city: Optional[str] = ""
    destination_country: Optional[str] = ""
    outbound_date: Optional[str] = ""
    return_date: Optional[str] = ""
    nights: Optional[int] = 0
    outbound_airline: Optional[str] = ""
    return_airline: Optional[str] = ""
    outbound_departure_time: Optional[str] = ""
    outbound_arrival_time: Optional[str] = ""
    return_departure_time: Optional[str] = ""
    return_arrival_time: Optional[str] = ""
    price: float
    booking_url: Optional[str] = ""
    outbound_booking_url: Optional[str] = ""
    return_booking_url: Optional[str] = ""
    mixed_airlines: bool = False
    trip_type: Optional[str] = "roundtrip"


class SavedFlightCreate(SavedFlightBase):
    pass


class SavedFlightResponse(SavedFlightBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime


# ─── Deal alerts ─────────────────────────────────────────────


class DealSettings(BaseModel):
    home_airports: List[str] = []
    alert_enabled: bool = False
    alert_min_nights: int = 2
    alert_max_nights: int = 5
    alert_horizon_days: int = 60
    alert_threshold_pct: int = 35
    alert_email_enabled: bool = True


class DealSettingsUpdate(BaseModel):
    home_airports: Optional[List[str]] = None
    alert_enabled: Optional[bool] = None
    alert_min_nights: Optional[int] = None
    alert_max_nights: Optional[int] = None
    alert_horizon_days: Optional[int] = None
    alert_threshold_pct: Optional[int] = None
    alert_email_enabled: Optional[bool] = None


class DealAlertResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    origin: str
    destination: str
    dest_city: Optional[str] = None
    dest_country: Optional[str] = None
    nights: Optional[int] = None
    price: float
    baseline_median: Optional[float] = None
    discount_pct: Optional[int] = None
    outbound_date: Optional[str] = None
    return_date: Optional[str] = None
    outbound_airline: Optional[str] = None
    return_airline: Optional[str] = None
    outbound_departure_time: Optional[str] = None
    outbound_arrival_time: Optional[str] = None
    return_departure_time: Optional[str] = None
    return_arrival_time: Optional[str] = None
    booking_url: Optional[str] = None
    outbound_booking_url: Optional[str] = None
    return_booking_url: Optional[str] = None
    mixed_airlines: bool = False
    seen: bool = False
    created_at: datetime


class DealFeed(BaseModel):
    alerts: List[DealAlertResponse] = []
    unseen: int = 0


class DealPriceRow(BaseModel):
    origin: str
    destination: str
    dest_city: Optional[str] = None
    dest_country: Optional[str] = None
    min_price: float
    avg_price: float
    max_price: float
    current_price: float
    airline: Optional[str] = None  # companhia(s) do preço atual
    samples: int
    last_captured: Optional[datetime] = None
    visited: bool = False  # retrocompat = visited_country
    visited_country: bool = False
    visited_city: bool = False


# ─── Dream places (wishlist) ─────────────────────────────────


class DreamPlaceCreate(BaseModel):
    name: str
    region: Optional[str] = None
    kind: Optional[str] = None
    notes: Optional[str] = None
    priority: int = 2
    image_query: Optional[str] = None


class DreamPlaceUpdate(BaseModel):
    notes: Optional[str] = None
    priority: Optional[int] = None
    region: Optional[str] = None
    kind: Optional[str] = None


class DreamPlaceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    dedupe_key: str
    name: str
    region: Optional[str] = None
    kind: Optional[str] = None
    notes: Optional[str] = None
    priority: int = 2
    image_query: Optional[str] = None
    created_at: datetime


# ─── Fotos de sítios ─────────────────────────────────────────


class PhotoResponse(BaseModel):
    found: bool
    url: Optional[str] = None
    author: Optional[str] = None
    author_url: Optional[str] = None
    source: Optional[str] = None


# ─── Pesquisas seguidas ──────────────────────────────────────


class WatchedSearchCreate(BaseModel):
    label: str
    params: FlightSearchRequest
    form: dict  # estado do formulário de pesquisa, para a reabrir tal e qual


class WatchedSearchResponse(BaseModel):
    id: int
    label: str
    form: dict
    trip_type: str
    best_price: Optional[float] = None
    prev_best_price: Optional[float] = None
    lowest_price: Optional[float] = None
    results: List[FlightResult] = []
    history: List[List] = []  # [["YYYY-MM-DD", preço], ...]
    seen: bool = True
    expired: bool = False
    last_run_at: Optional[datetime] = None
    last_error: Optional[str] = None
    created_at: datetime


class CalendarLeg(BaseModel):
    origin: str
    destination: str
    dest_city: str = ""
    dest_country: str = ""
    date: str
    price: float
    airline: str = ""
    dep_time: str = ""
    arr_time: str = ""
    booking_url: str = ""


class FlightCalendar(BaseModel):
    """Perna mais barata de cada dia por rota: `outbound` O→D, `inbound` D→O."""
    outbound: List[CalendarLeg] = []
    inbound: List[CalendarLeg] = []
