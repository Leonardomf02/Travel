from pydantic import BaseModel, ConfigDict
from datetime import date, datetime
from typing import Optional, List


# ─── Auth ────────────────────────────────────────────────────


class UserCreate(BaseModel):
    name: str
    email: str
    password: str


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


class UserProfileUpdate(BaseModel):
    is_student: Optional[bool] = None
    age: Optional[int] = None
    budget_level: Optional[str] = None  # "low" | "mid" | "high"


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


class VisitedPlaceCreate(BaseModel):
    city: str
    country: str
    visit_date: Optional[date] = None
    notes: Optional[str] = None
    rating: Optional[float] = None  # 0–10, passos de 0.5


class VisitedPlaceUpdate(BaseModel):
    city: Optional[str] = None
    country: Optional[str] = None
    visit_date: Optional[date] = None
    notes: Optional[str] = None
    rating: Optional[float] = None


class VisitedPlaceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    city: str
    country: str
    visit_date: Optional[date] = None
    notes: Optional[str] = None
    rating: Optional[float] = None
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


class TripCreate(BaseModel):
    destination: str
    country: str
    start_date: date
    end_date: date
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    travelers: int = 1
    notes: Optional[str] = None


class TripUpdate(BaseModel):
    destination: Optional[str] = None
    country: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    travelers: Optional[int] = None
    notes: Optional[str] = None


class TripResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    destination: str
    country: str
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
    exclude_visited: bool = False  # retrocompat; equivale a visited_filter="country"
    visited_filter: Optional[str] = None  # "off" | "city" | "country" | "both"
    trip_type: str = "roundtrip"  # "oneway" or "roundtrip"
    max_stops: Optional[int] = None  # None = any, 0 = direct only, 1 = max 1 stop, etc.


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
    booking_url: Optional[str] = None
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
    visited: bool = False
