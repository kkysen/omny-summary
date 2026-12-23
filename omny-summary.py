#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = [
#     "pandas",
#     "typer",
# ]
# ///

from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from itertools import pairwise
from pathlib import Path
import re
from typing import Self
from zipfile import ZipFile, is_zipfile
from zoneinfo import ZoneInfo
import pandas as pd
from pandas import DataFrame, Timestamp
import typer
from typer import Argument, Option


@dataclass(frozen=True)
class FareRules:
    start: date
    fare: Decimal
    weekly_cap: Decimal
    monday_weeks: bool
    """If weeks for the cap are Monday to Sunday, not 7 days from the first ride."""


# Newest first.
FARES = [
    FareRules(date(2026, 1, 4), Decimal("3.00"), Decimal(35), monday_weeks=False),
    FareRules(date(2023, 8, 20), Decimal("2.90"), Decimal(34), monday_weeks=False),
    FareRules(date(2022, 2, 28), Decimal("2.75"), Decimal(33), monday_weeks=True),
    # OMNY launched without a cap.
    FareRules(
        date(2019, 5, 31), Decimal("2.75"), Decimal("Infinity"), monday_weeks=False
    ),
]

WEEKLY_CAP_TRIP = "Free Trip – Weekly Fare Cap"


def fare_rules_on(day: date) -> FareRules:
    for rules in FARES:
        if day >= rules.start:
            return rules
    raise ValueError(f"no known fare for {day}, before {FARES[-1].start}")


def fare_on(day: date) -> Decimal:
    return fare_rules_on(day).fare


def is_in_week(first: date, day: date) -> bool:
    """If `day` is in the weekly cap's week whose first ride is on `first`."""
    days = 7 - first.weekday() if fare_rules_on(first).monday_weeks else 7
    return (day - first).days < days


def round_to_cent(amount: Decimal) -> Decimal:
    return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def percent(fraction: Decimal, total: Decimal) -> Decimal:
    return round_to_cent((fraction / total) * 100)


@dataclass
class FareCapResult:
    cap: "FareCap"
    fares: list[Decimal]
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
        fares = " then ".join(f"${fare}" for fare in self.fares)
        return f"${self.uncapped_fare} capped to ${self.capped_fare} (${self.fare_saved()} saved, {self.fare_saved_percent()}%, ${self.fare_per_ride()}/ride) with {self.caps_hit}/{self.max_fare_caps()} caps using a fare of {fares} and cap of ${self.cap.cap} per {self.cap.days} days"


@dataclass(init=False)
class FareCap:
    days: int
    cap: Decimal
    fare: Decimal | None
    """If `None`, the fare on each ride's date."""

    def __init__(self, days: int, cap: int, fare: Decimal | None = None):
        self.days = days
        self.cap = Decimal(cap)
        self.fare = fare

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
        fares: list[Decimal] = []
        total_uncapped_fare = Decimal(0)
        total_capped_fare = Decimal(0)
        caps_hit = 0

        for _, card_rides in rides.groupby("Transit Account #"):
            first: date | None = None
            spent = Decimal(0)
            for time in card_rides["Trip Time"]:
                day = time.date()
                if first is None or (day - first).days >= self.days:
                    first = day
                    spent = Decimal(0)
                fare = self.fare or fare_on(day)
                capped_fare = min(fare, self.cap - spent)
                spent += capped_fare
                fares.append(fare)
                total_uncapped_fare += fare
                total_capped_fare += capped_fare
                if capped_fare > 0 and spent == self.cap:
                    caps_hit += 1

        return FareCapResult(
            cap=self,
            fares=sorted(set(fares)),
            uncapped_fare=total_uncapped_fare,
            capped_fare=total_capped_fare,
            caps_hit=caps_hit,
            rides=len(rides),
            days=days,
        )


def read_requested_period(zip: ZipFile) -> tuple[Timestamp, Timestamp]:
    """The period an export covers, which can start before its first trip and end after its last."""
    meta = zip.read("meta.txt").decode()
    # `From` is the later one.
    match = re.search(r"From: ([-\d]+ [:\d]+)\s+To: ([-\d]+ [:\d]+)", meta)
    if not match:
        raise ValueError(f"invalid meta.txt: {meta!r}")
    end, start = (Timestamp(time) for time in match.groups())
    # The requested end can be after the export was made, which is in UTC.
    made = datetime(
        *zip.getinfo("trip_history.csv").date_time, tzinfo=timezone.utc
    ).astimezone(ZoneInfo("America/New_York"))
    return start, min(end, Timestamp(made.replace(tzinfo=None)))


def read_trip_history(path: Path) -> DataFrame:
    # Card and reference numbers are identifiers, not numbers.
    dtype = {"Reference": str, "Transit Account #": str}
    if is_zipfile(path):
        with ZipFile(path) as zip:
            with zip.open("trip_history.csv") as f:
                df = pd.read_csv(f, dtype=dtype)
            requested_period = read_requested_period(zip)
    else:
        df = pd.read_csv(path, dtype=dtype)
        requested_period = None

    # Older exports have UTC times with an offset, newer ones have New York times without one.
    # Convert to the latter.
    times = pd.to_datetime(df["Trip Time"])
    if times.dt.tz is not None:
        times = times.dt.tz_convert(ZoneInfo("America/New_York")).dt.tz_localize(None)
    df["Trip Time"] = times
    df["Fare"] = df["Fare Amount ($)"].str.replace("$", "", regex=False).apply(Decimal)
    df.attrs["requested period"] = requested_period
    return df


def combine_trip_histories(dfs: list[DataFrame]) -> DataFrame:
    """
    Combine exports that may overlap, oldest trip first.
    A trip is identified by its card and time.
    If exports disagree on a trip, the one with the latest trips wins.
    """
    dfs = sorted(dfs, key=lambda df: df["Trip Time"].max())
    df = pd.concat(dfs, ignore_index=True)
    df = df.drop_duplicates(["Transit Account #", "Trip Time"], keep="last")
    same_reference = df[df["Reference"].duplicated(keep=False)]
    if not same_reference.empty:
        raise ValueError(
            f"different trips have the same reference:\n{same_reference.to_string()}"
        )
    return df.sort_values("Trip Time", kind="stable", ignore_index=True)


def covered_periods(dfs: list[DataFrame]) -> list[tuple[Timestamp, Timestamp]]:
    """
    The periods the exports cover, with overlapping ones merged.
    They're limited to between the first and last trip.
    `.csv`s don't say what period they cover, so use their first and last trips.
    """
    first_trip = min(df["Trip Time"].min() for df in dfs)
    last_trip = max(df["Trip Time"].max() for df in dfs)
    periods: list[tuple[Timestamp, Timestamp]] = []
    for start, end in sorted(
        df.attrs["requested period"] or (df["Trip Time"].min(), df["Trip Time"].max())
        for df in dfs
    ):
        start = max(start, first_trip)
        end = min(end, last_trip)
        if periods and start <= periods[-1][1]:
            periods[-1] = (periods[-1][0], max(periods[-1][1], end))
        else:
            periods.append((start, end))
    return periods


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


@dataclass
class Ride:
    time: Timestamp
    fare: Decimal


@dataclass
class UncountedRides:
    """Rides that OMNY left out of the capped week that started after them."""

    rides: list[Ride]
    week_start: date

    def time(self) -> Timestamp:
        return self.rides[0].time


@dataclass
class DifferentFare:
    """A ride charged differently from its week's cap."""

    ride: Ride
    expected_fare: Decimal
    week_start: date

    def time(self) -> Timestamp:
        return self.ride.time


@dataclass
class WeeklyCapCheck:
    charged: Decimal
    expected: Decimal
    """For the same rides."""
    expected_without_free_rides: Decimal
    """Without the free rides that wouldn't have been free."""
    differences: list[UncountedRides | DifferentFare]
    rides: int
    unchecked_rides: int


def weekly_cap_fares(
    rides: list[Ride], skip_if_no_longer_free: bool = False
) -> list[Decimal]:
    """
    The fares that OMNY's weekly cap should give one card's `rides`.
    A week is 7 days, starting on the first ride after the last week,
    except that weeks were Monday to Sunday until 2023-08-20.
    With `skip_if_no_longer_free`, rides that were free but wouldn't have been are left out,
    since they may have been taken only because they were free.
    """
    fares: list[Decimal] = []
    first: date | None = None
    spent = Decimal(0)
    for ride in rides:
        day = ride.time.date()
        is_new_week = first is None or not is_in_week(first, day)
        rules = fare_rules_on(day)
        fare = min(
            rules.fare, rules.weekly_cap if is_new_week else rules.weekly_cap - spent
        )
        if skip_if_no_longer_free and ride.fare == 0 and fare > 0:
            continue
        if is_new_week:
            first = day
            spent = Decimal(0)
        spent += fare
        fares.append(fare)
    return fares


def week_from(rides: list[Ride], start: int) -> list[Ride]:
    """The rides in the week that starts with `rides[start]`."""
    first = rides[start].time.date()
    return [ride for ride in rides[start:] if is_in_week(first, ride.time.date())]


def matches_weekly_cap(week: list[Ride]) -> bool:
    return [ride.fare for ride in week] == weekly_cap_fares(week)


def check_weekly_caps(
    rides: DataFrame, periods: list[tuple[Timestamp, Timestamp]]
) -> WeeklyCapCheck:
    """Compare the fares charged to what the weekly cap should have given, per card."""
    check = WeeklyCapCheck(Decimal(0), Decimal(0), Decimal(0), [], 0, 0)
    for _, card_rides in rides.groupby("Transit Account #"):
        for period_start, period_end in periods:
            in_period = card_rides["Trip Time"].between(period_start, period_end)
            card = [
                Ride(time, fare)
                for time, fare in zip(
                    card_rides["Trip Time"][in_period], card_rides["Fare"][in_period]
                )
            ]

            # The first week may have started before the data does,
            # so start from the first week that matches.
            start = 0
            while (
                start < len(card)
                and (card[start].time.date() - period_start.date()).days < 7
                and not matches_weekly_cap(week_from(card, start))
            ):
                start += 1
            check.unchecked_rides += start
            card = card[start:]
            check.rides += len(card)
            check.charged += sum((ride.fare for ride in card), Decimal(0))
            check.expected += sum(weekly_cap_fares(card), Decimal(0))
            check.expected_without_free_rides += sum(
                weekly_cap_fares(card, skip_if_no_longer_free=True), Decimal(0)
            )

            start = 0
            while start < len(card):
                week = week_from(card, start)
                if matches_weekly_cap(week):
                    start += len(week)
                    continue
                # See if the charges fit a capped week that started on a later ride.
                for skipped in range(1, len(week)):
                    later_week = week_from(card, start + skipped)
                    is_capped = later_week[-1].fare < fare_on(
                        later_week[-1].time.date()
                    )
                    if is_capped and matches_weekly_cap(later_week):
                        check.differences.append(
                            UncountedRides(week[:skipped], later_week[0].time.date())
                        )
                        start += skipped
                        break
                else:
                    check.differences += [
                        DifferentFare(ride, expected_fare, week[0].time.date())
                        for ride, expected_fare in zip(week, weekly_cap_fares(week))
                        if ride.fare != expected_fare
                    ]
                    start += len(week)
    check.differences.sort(key=lambda difference: difference.time())
    return check


def print_weekly_cap_check(check: WeeklyCapCheck):
    time_format = "%m/%d/%Y %I:%M %p"
    date_format = "%m/%d/%Y"

    def compare(expected: Decimal) -> str:
        difference = check.charged - expected
        direction = "more" if difference >= 0 else "less"
        return f"expected ${expected} (charged ${abs(difference)} {direction})"

    print(f"Weekly Cap Check: charged ${check.charged} for {check.rides} rides")
    print(f"  for the same rides: {compare(check.expected)}")
    print(
        f"  without free rides that wouldn't have been free: {compare(check.expected_without_free_rides)}"
    )
    if check.unchecked_rides:
        print(
            f"  not checked: {check.unchecked_rides} rides whose week may have started before the data"
        )
    for diff in check.differences:
        match diff:
            case UncountedRides():
                week_start = diff.week_start.strftime(date_format)
                for ride in diff.rides:
                    print(
                        f"  {ride.time.strftime(time_format)}: charged ${ride.fare}, but not counted toward a cap (the capped week started {week_start})"
                    )
            case DifferentFare():
                week_start = diff.week_start.strftime(date_format)
                print(
                    f"  {diff.ride.time.strftime(time_format)}: charged ${diff.ride.fare}, expected ${diff.expected_fare} (week of {week_start})"
                )
    print()


def omny_summary(
    dfs: list[DataFrame], future_card: bool, other_fare_caps: list[FareCap]
):
    dfs = [df for df in dfs if not df.empty]
    if not dfs:
        raise ValueError("no trips in any export")
    df = combine_trip_histories(dfs)

    weekly_cap = FareCap(days=7, cap=34, fare=Decimal("2.90"))
    monthly_cap = FareCap(days=30, cap=132, fare=Decimal("2.90"))
    new_weekly_cap = FareCap(days=7, cap=35, fare=Decimal("3.00"))

    periods = covered_periods(dfs)
    total_days = sum((end - start).round("1D").days for start, end in periods)

    print(f"{len(df)} trips in {total_days} days")
    print()

    time_format = "%m/%d/%Y %I:%M %p"
    print(f"first: {periods[0][0].strftime(time_format)}")
    for (_, end), (start, _) in pairwise(periods):
        print(
            f"  gap: {end.strftime(time_format)} to {start.strftime(time_format)} (no data)"
        )
    print(f" last: {periods[-1][1].strftime(time_format)}")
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

    print_weekly_cap_check(check_weekly_caps(rides, periods))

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
    trip_history_paths: list[Path] = Argument(
        help="`trip_history.zip`s or `.csv`s from omny.info, which may overlap"
    ),
    future_card: bool = False,
    fare_cap: list[str] = Option(
        default=[],
        help="custom fare cap in the format $123/45 days, using the fare on each trip's date",
    ),
):
    dfs = [read_trip_history(path) for path in trip_history_paths]
    fare_caps = [FareCap.parse(cap) for cap in fare_cap]
    omny_summary(dfs, future_card=future_card, other_fare_caps=fare_caps)


if __name__ == "__main__":
    typer.run(main)
