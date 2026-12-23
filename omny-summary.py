#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = [
#     "pandas",
#     "typer",
# ]
# ///

from dataclasses import dataclass
from datetime import date
from decimal import ROUND_DOWN, ROUND_HALF_UP, ROUND_UP, Decimal
from pathlib import Path
import re
from typing import Self
from zipfile import ZipFile, is_zipfile
from zoneinfo import ZoneInfo
import pandas as pd
from pandas import DataFrame, Timestamp
import typer
from typer import Option


# The base fare from each date on, newest first.
FARES = [
    (date(2026, 1, 4), Decimal("3.00")),
    (date(2023, 8, 20), Decimal("2.90")),
]

WEEKLY_CAP_TRIP = "Free Trip – Weekly Fare Cap"


def fare_on(day: date) -> Decimal:
    for start, fare in FARES:
        if day >= start:
            return fare
    raise ValueError(f"no known fare for {day}, before {FARES[-1][0]}")


def round_to_cent(amount: Decimal) -> Decimal:
    return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def percent(fraction: Decimal, total: Decimal) -> Decimal:
    return round_to_cent((fraction / total) * 100)


@dataclass
class FareCapResult:
    cap: "FareCap"
    uncapped_fare: Decimal
    capped_fare: Decimal
    caps_hit: int
    rides: int
    days: int

    def fare_saved(self) -> Decimal:
        return self.uncapped_fare - self.capped_fare

    def fare_saved_percent(self) -> Decimal:
        return percent(self.fare_saved(), self.uncapped_fare)

    def fare_per_ride(self) -> Decimal:
        return round_to_cent(self.capped_fare / self.rides)

    def max_fare_caps(self) -> int:
        return self.days // self.cap.days

    def __str__(self) -> str:
        return f"${self.uncapped_fare} capped to ${self.capped_fare} (${self.fare_saved()} saved, {self.fare_saved_percent()}%, ${self.fare_per_ride()}/ride) with {self.caps_hit}/{self.max_fare_caps()} caps using a fare of ${self.cap.fare} and cap of ${self.cap.cap} per {self.cap.days} days"


@dataclass(init=False)
class FareCap:
    days: int
    cap: Decimal
    fare: Decimal
    trips: int
    last_fare: Decimal

    def __init__(self, days: int, cap: int, fare: Decimal = Decimal("2.90")):
        self.days = days
        self.cap = Decimal(cap)
        self.fare = fare
        self.trips = int((self.cap / self.fare).quantize(Decimal(1), rounding=ROUND_UP))
        trips_round_down = int(
            (self.cap / self.fare).quantize(Decimal(1), rounding=ROUND_DOWN)
        )
        if trips_round_down == self.trips:
            self.last_fare = self.fare
        else:
            self.last_fare = self.cap - self.fare * trips_round_down

    @classmethod
    def parse(cls, repr: str) -> Self:
        match = re.fullmatch(r"^\$(\d+)/(\d+) days$", repr)
        if not match:
            raise ValueError(f"invalid {cls} format: {repr!r}")
        cap = int(match.group(1))
        days = int(match.group(2))
        return cls(days=days, cap=cap)

    def calculate_savings(self, rides: DataFrame, days: int) -> FareCapResult:
        """
        `rides` are the paid or capped rides (no transfers), oldest first.
        OMNY caps each card separately, so each card is simulated separately.
        """
        total_capped_fare = Decimal(0)
        caps_hit = 0

        for _, card_rides in rides.groupby("Transit Account #"):
            first: date | None = None
            trips = 0
            for time in card_rides["Trip Time"]:
                day = time.date()
                if first is None or (day - first).days >= self.days:
                    first = day
                    trips = 1
                else:
                    trips += 1
                if trips < self.trips:
                    total_capped_fare += self.fare
                elif trips == self.trips:
                    total_capped_fare += self.last_fare
                    caps_hit += 1

        return FareCapResult(
            cap=self,
            uncapped_fare=self.fare * len(rides),
            capped_fare=total_capped_fare,
            caps_hit=caps_hit,
            rides=len(rides),
            days=days,
        )


def read_trip_history(path: Path) -> DataFrame:
    if is_zipfile(path):
        with ZipFile(path) as zip:
            with zip.open("trip_history.csv") as f:
                df = pd.read_csv(f)
    else:
        df = pd.read_csv(path)

    # Older exports have UTC times with an offset, newer ones have New York times without one.
    # Convert to the latter.
    times = pd.to_datetime(df["Trip Time"])
    if times.dt.tz is not None:
        times = times.dt.tz_convert(ZoneInfo("America/New_York")).dt.tz_localize(None)
    df["Trip Time"] = times
    df["Fare"] = df["Fare Amount ($)"].str.replace("$", "", regex=False).apply(Decimal)
    return df


def count_weeks_capped(rides: DataFrame) -> int:
    """
    Count the weeks that hit the weekly cap, per card.
    Each is a run of reduced fares, starting with a partial or free one.
    There can be more than one partial fare in a run,
    as when the cap rose from $34 to $35 in the middle of a week.
    """
    weeks = 0
    for _, card_rides in rides.groupby("Transit Account #"):
        run_start: date | None = None
        for time, fare, full_fare in zip(
            card_rides["Trip Time"], card_rides["Fare"], card_rides["Full Fare"]
        ):
            day = time.date()
            if fare >= full_fare:
                run_start = None
            elif run_start is None or (day - run_start).days >= 7:
                run_start = day
                weeks += 1
    return weeks


def omny_summary(df: DataFrame, future_card: bool, other_fare_caps: list[FareCap]):
    df = df.sort_values("Trip Time", kind="stable", ignore_index=True)

    weekly_cap = FareCap(days=7, cap=34, fare=Decimal("2.90"))
    monthly_cap = FareCap(days=30, cap=132, fare=Decimal("2.90"))
    new_weekly_cap = FareCap(days=7, cap=35, fare=Decimal("3.00"))

    first_trip_time: Timestamp = df["Trip Time"].iloc[0]
    last_trip_time: Timestamp = df["Trip Time"].iloc[-1]
    total_days = (last_trip_time - first_trip_time).round("1D").days

    print(f"{len(df)} trips in {total_days} days")
    print()

    time_format = "%m/%d/%Y %I:%M %p"
    print(f"first: {first_trip_time.strftime(time_format)}")
    print(f" last: {last_trip_time.strftime(time_format)}")
    print()

    # "UNKNOWN" trips are charged the base fare and count toward the weekly cap.
    is_nyct = df["Mode"].isin(["Subway", "Bus", "UNKNOWN"])
    mode = df["Mode"].value_counts().rename(index={"Light Rail": "JFK AirTrain"})
    mode["NYCT"] = is_nyct.sum()
    print(mode.to_string())
    print()

    # Newer exports list free transfers as "Stored Value" for $0.00 instead of "Free Transfer".
    is_transfer = (df["Fare"] == 0) & (df["Product Type"] != WEEKLY_CAP_TRIP)
    product_type = df["Product Type"].mask(is_transfer, "Free Transfer").value_counts()
    print(product_type.to_string())
    print()

    fare_amount = df["Fare Amount ($)"].value_counts()
    print(fare_amount.to_string())
    print()

    rides = df[is_nyct & ~is_transfer].copy()
    rides["Full Fare"] = [fare_on(time.date()) for time in rides["Trip Time"]]

    total_fare = sum(df["Fare"], Decimal(0))
    total_nyct_fare = sum(rides["Fare"], Decimal(0))
    fare_saved = sum(rides["Full Fare"], Decimal(0)) - total_nyct_fare
    uncapped_fare = total_fare + fare_saved
    weeks_capped = count_weeks_capped(rides)
    fare_per_ride = total_nyct_fare / len(rides)
    print(f"    Total Fare: ${total_fare}")
    print(f"  Weeks Capped: {weeks_capped}")
    print(f"Fare Cap Saved: ${fare_saved}, {percent(fare_saved, uncapped_fare)}%")
    print(f" Uncapped Fare: ${uncapped_fare}")
    print(f" Fare per Ride: ${round_to_cent(fare_per_ride)}")
    print()

    if future_card:
        future_fare_saved = (
            round_to_cent(Decimal("0.05") * total_fare) + 5 * weeks_capped
        )
        print(
            f"Future Card Savings: ${future_fare_saved}, {percent(future_fare_saved, total_fare)}%"
        )
        print(
            f"   Combined Savings: ${future_fare_saved + fare_saved}, {percent(future_fare_saved + fare_saved, uncapped_fare)}%"
        )
        fare_per_ride = (total_nyct_fare - future_fare_saved) / len(rides)
        print(f"      Fare per Ride: ${round_to_cent(fare_per_ride)}")
        print()

    for cap in [weekly_cap, monthly_cap, new_weekly_cap]:
        print(f"{cap.calculate_savings(rides, total_days)}")
    if other_fare_caps:
        print()
    for cap in other_fare_caps:
        print(f"{cap.calculate_savings(rides, total_days)}")


def main(
    trip_history_path: Path,
    future_card: bool = False,
    fare_cap: list[str] = Option(
        default=[], help="custom fare cap in the format $123/45 days"
    ),
):
    df = read_trip_history(trip_history_path)
    fare_caps = [FareCap.parse(cap) for cap in fare_cap]
    omny_summary(df, future_card=future_card, other_fare_caps=fare_caps)


if __name__ == "__main__":
    typer.run(main)
