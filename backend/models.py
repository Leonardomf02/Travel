from sqlalchemy import Column, Integer, String, Float, Date, DateTime, ForeignKey, Text, Boolean, Index
from sqlalchemy.orm import relationship
from datetime import datetime

from database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    # Travel profile (used by AI itinerary to adjust pricing/suggestions)
    is_student = Column(Boolean, default=False)
    age = Column(Integer, nullable=True)
    budget_level = Column(String(10), nullable=True)  # "low" | "mid" | "high"

    # Deal alerts: aeroportos-base + preferências de vigilância de preços
    home_airports = Column(Text, nullable=True)  # JSON list de IATA, ex. ["KRK","KTW"]
    alert_enabled = Column(Boolean, default=False)
    alert_min_nights = Column(Integer, default=2)
    alert_max_nights = Column(Integer, default=5)
    alert_horizon_days = Column(Integer, default=60)
    alert_threshold_pct = Column(Integer, default=35)  # deal se preço <= mediana*(1-pct/100)
    alert_email_enabled = Column(Boolean, default=True)

    visited_places = relationship("VisitedPlace", back_populates="user", cascade="all, delete-orphan")
    visited_countries = relationship("VisitedCountry", back_populates="user", cascade="all, delete-orphan")
    trips = relationship("Trip", back_populates="user", cascade="all, delete-orphan")
    country_guides = relationship("CountryGuide", back_populates="user", cascade="all, delete-orphan")
    deal_alerts = relationship("DealAlert", back_populates="user", cascade="all, delete-orphan")


class VisitedPlace(Base):
    __tablename__ = "visited_places"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="SET NULL"), nullable=True)
    city = Column(String(100), nullable=False)
    country = Column(String(100), nullable=False)
    visit_date = Column(Date, nullable=True)
    notes = Column(Text, nullable=True)
    rating = Column(Float, nullable=True)  # 0–10, passos de 0.5
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="visited_places")
    trip = relationship("Trip", back_populates="visited_place")
    expenses = relationship(
        "VisitedPlaceExpense", back_populates="visited_place", cascade="all, delete-orphan"
    )

    @property
    def total_spent(self):
        return sum(e.amount for e in self.expenses) if self.expenses else 0.0


class VisitedCountry(Base):
    """Nota geral e notas de um país visitado (as cidades vivem em VisitedPlace).
    Um registo por (user, country)."""
    __tablename__ = "visited_countries"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    country = Column(String(100), nullable=False)
    rating = Column(Float, nullable=True)  # 0–10, passos de 0.5
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="visited_countries")

    __table_args__ = (
        Index("ix_visited_country_user", "user_id", "country"),
    )


class VisitedPlaceExpense(Base):
    __tablename__ = "visited_place_expenses"

    id = Column(Integer, primary_key=True, index=True)
    visited_place_id = Column(Integer, ForeignKey("visited_places.id"), nullable=False)
    category = Column(String(50), nullable=False)
    amount = Column(Float, nullable=False)
    description = Column(String(255), nullable=True)

    visited_place = relationship("VisitedPlace", back_populates="expenses")


class Trip(Base):
    __tablename__ = "trips"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    destination = Column(String(100), nullable=False)
    country = Column(String(100), nullable=False)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    start_time = Column(String(5), nullable=True)  # "HH:MM" — arrival time at destination
    end_time = Column(String(5), nullable=True)    # "HH:MM" — departure time from destination
    travelers = Column(Integer, default=1)
    notes = Column(Text, nullable=True)
    rating_overall = Column(Integer, nullable=True)
    rating_people = Column(Integer, nullable=True)
    rating_food = Column(Integer, nullable=True)
    rating_sights = Column(Integer, nullable=True)
    rating_girls = Column(Integer, nullable=True)
    review_notes = Column(Text, nullable=True)
    itinerary_json = Column(Text, nullable=True)  # serialized AI itinerary
    itinerary_prompt = Column(Text, nullable=True)  # initial user prompt
    itinerary_history_json = Column(Text, nullable=True)  # JSON list of all user instructions (initial + modifies)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="trips")
    expenses = relationship("TripExpense", back_populates="trip", cascade="all, delete-orphan")
    visited_place = relationship(
        "VisitedPlace", back_populates="trip", uselist=False, cascade="all, delete-orphan"
    )

    @property
    def total_expense(self):
        return sum(e.amount for e in self.expenses) if self.expenses else 0.0


class CountryGuide(Base):
    __tablename__ = "country_guides"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    country = Column(String(100), nullable=False)
    data_json = Column(Text, nullable=False)  # serialized AI guide
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="country_guides")


class TripExpense(Base):
    __tablename__ = "trip_expenses"

    id = Column(Integer, primary_key=True, index=True)
    trip_id = Column(Integer, ForeignKey("trips.id"), nullable=False)
    category = Column(String(50), nullable=False)
    amount = Column(Float, nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    trip = relationship("Trip", back_populates="expenses")


class PriceSnapshot(Base):
    """Histórico de preços por rota (global, partilhado entre users).

    Cada scan grava o par ida+volta mais barato encontrado para (origin, destination).
    A baseline (mediana) por rota é calculada a partir destas linhas.
    """
    __tablename__ = "price_snapshots"

    id = Column(Integer, primary_key=True, index=True)
    origin = Column(String(3), nullable=False)
    destination = Column(String(3), nullable=False)
    dest_city = Column(String(100), nullable=True)
    dest_country = Column(String(100), nullable=True)
    nights = Column(Integer, nullable=True)
    price = Column(Float, nullable=False)  # EUR, ida+volta
    outbound_date = Column(String(10), nullable=True)
    return_date = Column(String(10), nullable=True)
    outbound_airline = Column(String(40), nullable=True)  # ex. "Ryanair"
    return_airline = Column(String(40), nullable=True)    # pode diferir da ida
    booking_url = Column(Text, nullable=True)
    captured_at = Column(DateTime, default=datetime.utcnow, index=True)

    __table_args__ = (
        Index("ix_snapshot_route", "origin", "destination", "captured_at"),
    )


class DealAlert(Base):
    """Um deal detetado para um user (feed + dedupe do que já foi avisado)."""
    __tablename__ = "deal_alerts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    origin = Column(String(3), nullable=False)
    destination = Column(String(3), nullable=False)
    dest_city = Column(String(100), nullable=True)
    dest_country = Column(String(100), nullable=True)
    nights = Column(Integer, nullable=True)
    price = Column(Float, nullable=False)
    baseline_median = Column(Float, nullable=True)
    discount_pct = Column(Integer, nullable=True)  # % abaixo da mediana
    outbound_date = Column(String(10), nullable=True)
    return_date = Column(String(10), nullable=True)
    outbound_airline = Column(String(40), nullable=True)
    return_airline = Column(String(40), nullable=True)
    booking_url = Column(Text, nullable=True)
    seen = Column(Boolean, default=False)
    notified = Column(Boolean, default=False)  # email enviado
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="deal_alerts")
