#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = [
#     "pandas",
#     "typer",
# ]
# ///

from dataclasses import dataclass
from decimal import ROUND_DOWN, ROUND_HALF_UP, ROUND_UP, Decimal
from pathlib import Path
import re
from typing import Self, cast
from zipfile import ZipFile, is_zipfile
from zoneinfo import ZoneInfo
import pandas as pd
from pandas import DataFrame, Series, Timestamp
import typer
from typer import Option


FARE = Decimal("2.90")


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

    def __init__(self, days: int, cap: int, fare: Decimal = FARE):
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

    def calculate_savings(self, df: DataFrame) -> FareCapResult:
        first = Timestamp.min
        trips = 0
        rides = 0

        total_uncapped_fare = Decimal(0)
        total_capped_fare = Decimal(0)
        caps_hit = 0

        first_trip_time: Timestamp = df.iloc[-1]["Trip Time"]
        last_trip_time: Timestamp = df.iloc[0]["Trip Time"]
        days = (last_trip_time - first_trip_time).round("1D").days

        for i, trip in df.iloc[::-1].iterrows():
            time: Timestamp = trip["Trip Time"]
            mode = trip["Mode"]
            product_type = trip["Product Type"]
            _fare = Decimal(str(trip["Fare Amount ($)"]).lstrip("$"))
            nyct = mode == "Subway" or mode == "Bus"
            non_transfer = (
                product_type == "PAYGO"
                or product_type == "Stored Value"
                or product_type == "Free Trip – Weekly Fare Cap"
            )

            if not nyct or not non_transfer:
                continue

            rides += 1
            uncapped_fare = self.fare

            days_since_first = (time.date() - first.date()).days
            if days_since_first >= self.days:
                first = time
                # print(first.date())
                trips = 1
            else:
                trips += 1
            if trips < self.trips:
                capped_fare = self.fare
            elif trips == self.trips:
                capped_fare = self.last_fare
                caps_hit += 1
            else:
                capped_fare = Decimal(0)

            total_uncapped_fare += uncapped_fare
            total_capped_fare += capped_fare

            if self.days == 7:
                pass
                # print(
                #     f"time={time.strftime("%m/%d/%Y %I:%M %p")}, days={days_since_first}, trips={trips}, fare={fare}, capped_fare={capped_fare}, type={product_type}"
                # )

        return FareCapResult(
            cap=self,
            uncapped_fare=total_uncapped_fare,
            capped_fare=total_capped_fare,
            caps_hit=caps_hit,
            rides=rides,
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
    return df


def omny_summary(df: DataFrame, future_card: bool, other_fare_caps: list[FareCap]):
    weekly_cap = FareCap(days=7, cap=34)
    monthly_cap = FareCap(days=30, cap=132)
    new_weekly_cap = FareCap(days=7, cap=35, fare=Decimal("3.00"))

    trip_times: Series[Timestamp] = df["Trip Time"]
    first_trip_time = trip_times.iloc[-1]
    last_trip_time = trip_times.iloc[0]
    total_days = (last_trip_time - first_trip_time).round("1D").days

    print(f"{len(df)} trips in {total_days} days")
    print()

    print(f"first: {first_trip_time.strftime('%m/%d/%Y %I:%M %p')}")
    print(f" last: {last_trip_time.strftime('%m/%d/%Y %I:%M %p')}")
    print()

    mode = df["Mode"].value_counts().rename(index={"Light Rail": "JFK AirTrain"})
    mode["NYCT"] = mode["Subway"] + mode["Bus"]
    print(mode.to_string())
    print()

    product_type = df["Product Type"].value_counts()
    print(product_type.to_string())
    print()

    fare_amount = df["Fare Amount ($)"].value_counts()
    print(fare_amount.to_string())
    print()

    def calc_fare(df: DataFrame) -> Series:
        return df["Fare Amount ($)"].str.replace("$", "", regex=False).apply(Decimal)

    fare = calc_fare(df)
    total_fare = cast(Decimal, fare.sum())
    fare_saved = (
        product_type["Free Trip – Weekly Fare Cap"]
        + fare_amount[f"${weekly_cap.last_fare}"]
    ) * FARE
    uncapped_fare = total_fare + fare_saved
    weeks_capped = fare_amount[f"${weekly_cap.last_fare}"]
    nyct_fare = calc_fare(df[df["Mode"].isin(["Subway", "Bus"])])
    total_nyct_fare = cast(Decimal, nyct_fare.sum())
    fare_per_ride = total_nyct_fare / len(nyct_fare)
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
        fare_per_ride = (total_nyct_fare - future_fare_saved) / len(nyct_fare)
        print(f"      Fare per Ride: ${round_to_cent(fare_per_ride)}")
        print()

    for cap in [weekly_cap, monthly_cap, new_weekly_cap]:
        print(f"{cap.calculate_savings(df)}")
    if other_fare_caps:
        print()
    for cap in other_fare_caps:
        print(f"{cap.calculate_savings(df)}")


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
