import json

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
    gender = Column(String(1), nullable=True)  # "m" | "f"
    # Sugestões do dia: quando quer viajar (JSON ["2027-01", ...]) e quantas noites
    sugg_months = Column(Text, nullable=True)
    sugg_min_nights = Column(Integer, nullable=True)
    sugg_max_nights = Column(Integer, nullable=True)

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
    place_guides = relationship("PlaceGuide", back_populates="user", cascade="all, delete-orphan")
    deal_alerts = relationship("DealAlert", back_populates="user", cascade="all, delete-orphan")
    saved_flights = relationship("SavedFlight", back_populates="user", cascade="all, delete-orphan")
    dream_places = relationship("DreamPlace", back_populates="user", cascade="all, delete-orphan")


class VisitedPlace(Base):
    __tablename__ = "visited_places"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="SET NULL"), nullable=True)
    city = Column(String(100), nullable=False)
    country = Column(String(100), nullable=False)
    visit_date = Column(Date, nullable=True)
    notes = Column(Text, nullable=True)
    rating = Column(Float, nullable=True)  # 0–10, passos de 0.5 (nota geral)
    rating_food = Column(Float, nullable=True)
    rating_sights = Column(Float, nullable=True)
    rating_night = Column(Float, nullable=True)
    rating_girls = Column(Float, nullable=True)
    spots_json = Column(Text, nullable=True)  # JSON [{"name": ..., "note": ...}]
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="visited_places")
    trip = relationship("Trip", back_populates="visited_place")
    expenses = relationship(
        "VisitedPlaceExpense", back_populates="visited_place", cascade="all, delete-orphan"
    )

    @property
    def total_spent(self):
        return sum(e.amount for e in self.expenses) if self.expenses else 0.0

    # Os sítios onde se foi dentro da cidade (restaurantes, bares, miradouros).
    @property
    def spots(self):
        try:
            return json.loads(self.spots_json) if self.spots_json else []
        except ValueError:
            return []

    @spots.setter
    def spots(self, value):
        self.spots_json = json.dumps(value or [], ensure_ascii=False)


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
    # destination/country = primeira cidade da lista. Continuam a existir porque
    # meia app (fotos, sítios visitados, sugestões) trata a viagem como um sítio só.
    destination = Column(String(100), nullable=False)
    country = Column(String(100), nullable=False)
    cities_json = Column(Text, nullable=True)  # JSON [{"city": ..., "country": ...}, ...]
    # "exact" = viagem marcada, com datas. "flexible" = ainda é uma ideia: sabe-se
    # mais ou menos quantos dias e em que meses, e as datas abaixo são provisórias.
    date_mode = Column(String(10), default="exact")
    approx_days = Column(Integer, nullable=True)   # modo flexible: ~quantos dias
    months_json = Column(Text, nullable=True)      # modo flexible: JSON ["2026-09", ...]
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
    # Plano pedido enquanto a IA estava em baixo: fica em fila e o servidor volta
    # a tentar de hora a hora, em vez de prender o browser à espera dos agentes.
    plan_status = Column(String(10), nullable=True)   # None | "pending"
    plan_prompt = Column(Text, nullable=True)         # o pedido que ficou à espera
    plan_attempts = Column(Integer, default=0)
    plan_last_attempt = Column(DateTime, nullable=True)
    plan_error = Column(Text, nullable=True)          # porque falhou da última vez
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="trips")
    expenses = relationship("TripExpense", back_populates="trip", cascade="all, delete-orphan")
    visited_place = relationship(
        "VisitedPlace", back_populates="trip", uselist=False, cascade="all, delete-orphan"
    )

    @property
    def total_expense(self):
        return sum(e.amount for e in self.expenses) if self.expenses else 0.0

    @property
    def cities(self) -> list[dict]:
        """Cidades da viagem. Viagens antigas (sem lista) valem por destination."""
        if self.cities_json:
            try:
                parsed = json.loads(self.cities_json)
            except ValueError:
                parsed = None
            if isinstance(parsed, list) and parsed:
                return [c for c in parsed if isinstance(c, dict) and c.get("city")]
        return [{"city": self.destination, "country": self.country}]

    @property
    def months(self) -> list[str]:
        if not self.months_json:
            return []
        try:
            parsed = json.loads(self.months_json)
        except ValueError:
            return []
        return [str(m) for m in parsed] if isinstance(parsed, list) else []

    @property
    def is_flexible(self) -> bool:
        return self.date_mode == "flexible"


class PlaceGuide(Base):
    """Guia gerado por IA para um sítio qualquer — país, região, ilha, cidade ou
    zona natural (ex. Lapland). A tabela mantém o nome antigo por retrocompat."""
    __tablename__ = "country_guides"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    name = Column("country", String(100), nullable=False)
    kind = Column("place_kind", String(30), nullable=True)      # país|região|ilha|cidade|natureza
    region = Column("place_region", String(120), nullable=True)  # onde fica (país/continente)
    data_json = Column(Text, nullable=False)  # serialized AI guide
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="place_guides")


class DreamPlace(Base):
    """Sítio que o user quer visitar um dia (wishlist). Pode ser um país, uma
    região, uma cidade ou um spot concreto vindo de um guia."""
    __tablename__ = "dream_places"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    dedupe_key = Column(String(240), nullable=False)  # name|region normalizados
    name = Column(String(120), nullable=False)
    region = Column(String(120), nullable=True)   # país/zona onde fica
    kind = Column(String(30), nullable=True)      # país|região|ilha|cidade|spot
    notes = Column(Text, nullable=True)
    priority = Column(Integer, default=2)         # 1 = um dia, 2 = quero mesmo, 3 = próxima viagem
    image_query = Column(String(160), nullable=True)  # termo em inglês para a foto
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="dream_places")

    __table_args__ = (
        Index("ix_dream_place_user", "user_id", "dedupe_key", unique=True),
    )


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


class SavedFlight(Base):
    """Voo/sugestão que o user marcou para guardar (dos Voos ou dos Deals).

    Guarda um snapshot do voo (o preço/URL podem expirar). O fingerprint identifica
    o mesmo voo de forma estável para dedupe e para o botão fazer toggle no UI.
    """
    __tablename__ = "saved_flights"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    fingerprint = Column(String(160), nullable=False)
    source = Column(String(20), nullable=True)  # "flights" | "deals"
    origin_code = Column(String(3), nullable=False)
    origin_city = Column(String(100), nullable=True)
    destination_code = Column(String(3), nullable=False)
    destination_city = Column(String(100), nullable=True)
    destination_country = Column(String(100), nullable=True)
    outbound_date = Column(String(10), nullable=True)
    return_date = Column(String(10), nullable=True)
    nights = Column(Integer, nullable=True)
    outbound_airline = Column(String(40), nullable=True)
    return_airline = Column(String(40), nullable=True)
    outbound_departure_time = Column(String(10), nullable=True)
    outbound_arrival_time = Column(String(10), nullable=True)
    return_departure_time = Column(String(10), nullable=True)
    return_arrival_time = Column(String(10), nullable=True)
    price = Column(Float, nullable=False)
    booking_url = Column(Text, nullable=True)
    outbound_booking_url = Column(Text, nullable=True)
    return_booking_url = Column(Text, nullable=True)
    mixed_airlines = Column(Boolean, default=False)
    trip_type = Column(String(10), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="saved_flights")

    __table_args__ = (
        Index("ix_saved_flight_user", "user_id", "fingerprint", unique=True),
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
    outbound_departure_time = Column(String(5), nullable=True)
    outbound_arrival_time = Column(String(5), nullable=True)
    return_departure_time = Column(String(5), nullable=True)
    return_arrival_time = Column(String(5), nullable=True)
    booking_url = Column(Text, nullable=True)
    outbound_booking_url = Column(Text, nullable=True)
    return_booking_url = Column(Text, nullable=True)
    mixed_airlines = Column(Boolean, default=False)
    seen = Column(Boolean, default=False)
    notified = Column(Boolean, default=False)  # email enviado
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="deal_alerts")


class PhotoCache(Base):
    """Fotos de sítios já resolvidas (global, partilhada entre users).

    O Unsplash tem limites de pedidos por hora, e os mesmos sítios repetem-se
    muito entre páginas e utilizadores — sem isto gastava-se a quota à toa.
    """
    __tablename__ = "photo_cache"

    id = Column(Integer, primary_key=True, index=True)
    query = Column(String(200), unique=True, nullable=False, index=True)
    url = Column(Text, nullable=True)  # NULL = procurámos e não havia nada
    author = Column(String(120), nullable=True)
    author_url = Column(Text, nullable=True)
    source = Column(String(20), nullable=True)  # unsplash, ...
    created_at = Column(DateTime, default=datetime.utcnow)


class WatchedSearch(Base):
    """Pesquisa de voos que o user pediu para seguir: corre 1x/dia e guarda os
    resultados, o melhor preço e o histórico desse melhor preço."""
    __tablename__ = "watched_searches"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    label = Column(String(200), nullable=False)
    params_json = Column(Text, nullable=False)  # corpo do POST /flights/search
    form_json = Column(Text, nullable=False)    # estado do formulário (reabrir + dedupe)
    best_price = Column(Float, nullable=True)
    prev_best_price = Column(Float, nullable=True)  # melhor preço da corrida anterior
    lowest_price = Column(Float, nullable=True)     # mínimo de sempre
    results_json = Column(Text, nullable=True)
    history_json = Column(Text, nullable=True)  # [["YYYY-MM-DD", melhor preço], ...]
    seen = Column(Boolean, default=True)        # False = baixou e ainda não foi visto
    last_run_at = Column(DateTime, nullable=True)
    last_error = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class DailySuggestion(Base):
    """Sugestões de sítios do dia para um user, geradas pela IA 1x/dia.
    O que não for guardado nos Guardados perde-se no dia seguinte."""
    __tablename__ = "daily_suggestions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    day = Column(String(10), nullable=False)  # YYYY-MM-DD (hora de Lisboa)
    data_json = Column(Text, nullable=False)  # [{name, kind, region, ...}]
    created_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (Index("ix_daily_suggestion_user_day", "user_id", "day", unique=True),)
