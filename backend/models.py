from sqlalchemy import Column, Integer, String, Float, Date, DateTime, ForeignKey, Text, Boolean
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

    visited_places = relationship("VisitedPlace", back_populates="user", cascade="all, delete-orphan")
    trips = relationship("Trip", back_populates="user", cascade="all, delete-orphan")


class VisitedPlace(Base):
    __tablename__ = "visited_places"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="SET NULL"), nullable=True)
    city = Column(String(100), nullable=False)
    country = Column(String(100), nullable=False)
    visit_date = Column(Date, nullable=True)
    notes = Column(Text, nullable=True)
    rating = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="visited_places")
    trip = relationship("Trip", back_populates="visited_place")
    expenses = relationship(
        "VisitedPlaceExpense", back_populates="visited_place", cascade="all, delete-orphan"
    )

    @property
    def total_spent(self):
        return sum(e.amount for e in self.expenses) if self.expenses else 0.0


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


class TripExpense(Base):
    __tablename__ = "trip_expenses"

    id = Column(Integer, primary_key=True, index=True)
    trip_id = Column(Integer, ForeignKey("trips.id"), nullable=False)
    category = Column(String(50), nullable=False)
    amount = Column(Float, nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    trip = relationship("Trip", back_populates="expenses")
