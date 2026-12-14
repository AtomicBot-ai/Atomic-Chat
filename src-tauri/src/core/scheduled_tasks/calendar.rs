use chrono::{DateTime, Datelike, Days, Months, NaiveDate, NaiveTime, TimeDelta, TimeZone, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Frequency {
    Once,
    Hourly,
    Daily,
    Weekly,
    Monthly,
}

/// Local calendar anchor and fixed IANA zone. Weekly days use ISO numbers (Mon=1).
#[derive(Clone, Deserialize, Serialize, PartialEq)]
pub struct Schedule {
    frequency: Frequency,
    date: NaiveDate,
    time: String,
    zone: Tz,
    interval: u16,
    weekdays: Vec<u8>,
}

impl Schedule {
    pub fn next(&self, after: i64) -> Result<Option<i64>, String> {
        let start = self.date;
        let time = NaiveTime::parse_from_str(&self.time, "%H:%M").map_err(|_| "Invalid time")?;
        let step = u32::from(self.interval);
        if !(1..=999).contains(&step)
            || !(1970..=9999).contains(&start.year())
            || (self.frequency == Frequency::Weekly
                && (self.weekdays.is_empty() || self.weekdays.iter().any(|d| !(1..=7).contains(d))))
        {
            return Err("Invalid schedule".into());
        }
        let now = DateTime::<Utc>::from_timestamp_millis(after)
            .ok_or("Invalid timestamp")?
            .with_timezone(&self.zone);
        let today = now.date_naive();
        let local = |d: NaiveDate| self.zone.from_local_datetime(&d.and_time(time)).earliest();
        let millis = |d: DateTime<Tz>| d.timestamp_millis();
        match self.frequency {
            Frequency::Once => {
                let at = local(start).ok_or("This local time does not exist")?;
                return Ok((at > now).then(|| millis(at)));
            }
            Frequency::Hourly => {
                let first = local(start).ok_or("This local time does not exist")?;
                let hours = i64::from(step);
                let n = if first > now {
                    0
                } else {
                    (now - first).num_hours() / hours + 1
                };
                return Ok(first
                    .checked_add_signed(TimeDelta::hours(n * hours))
                    .map(millis));
            }
            _ => {}
        }
        // Always calculate from the anchor. In particular January 31 -> Feb 28 -> March 31.
        // Skip nonexistent wall times and choose only the first occurrence of an overlap.
        let days = (today - start).num_days().max(0) as u32;
        let months = ((today.year() - start.year()) * 12 + today.month() as i32
            - start.month() as i32)
            .max(0) as u32;
        let weekday = start.weekday().num_days_from_monday();
        let mut period = match self.frequency {
            Frequency::Weekly => (days + weekday) / 7 / step,
            Frequency::Monthly => months / step,
            _ => days / step,
        };
        for _ in 0..400 {
            let offset = period * step;
            let base = match self.frequency {
                Frequency::Monthly => start.checked_add_months(Months::new(offset)),
                Frequency::Weekly => start
                    .checked_sub_days(Days::new(weekday.into()))
                    .and_then(|d| d.checked_add_days(Days::new(u64::from(offset) * 7))),
                _ => start.checked_add_days(Days::new(offset.into())),
            }
            .ok_or("Date out of range")?;
            for i in 0..if self.frequency == Frequency::Weekly {
                7
            } else {
                1
            } {
                if self.frequency == Frequency::Weekly && !self.weekdays.contains(&(i + 1)) {
                    continue;
                }
                let date = base
                    .checked_add_days(Days::new(i.into()))
                    .ok_or("Date out of range")?;
                if date >= start {
                    if let Some(at) = local(date).filter(|at| *at > now) {
                        return Ok(Some(millis(at)));
                    }
                }
            }
            period += 1;
        }
        Err("No valid local time for schedule".into())
    }
}

#[tauri::command]
pub fn scheduled_preview(schedule: Schedule) -> Result<Option<i64>, String> {
    schedule.next(Utc::now().timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(s: &str) -> i64 {
        DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }
    fn schedule(frequency: Frequency, date: &str, time: &str) -> Schedule {
        Schedule {
            frequency,
            date: date.parse().unwrap(),
            time: time.into(),
            zone: chrono_tz::America::New_York,
            interval: 1,
            weekdays: vec![1, 5],
        }
    }
    #[test]
    fn calendar_boundaries() {
        let s = schedule(Frequency::Monthly, "2026-01-31", "09:00");
        assert_eq!(
            s.next(at("2026-01-31T14:00:00Z")),
            Ok(Some(at("2026-02-28T14:00:00Z")))
        );
        assert_eq!(
            s.next(at("2026-02-28T14:00:00Z")),
            Ok(Some(at("2026-03-31T13:00:00Z")))
        );
        let s = schedule(Frequency::Weekly, "2026-01-07", "10:00");
        assert_eq!(
            s.next(at("2026-01-01T12:00:00Z")),
            Ok(Some(at("2026-01-09T15:00:00Z")))
        );
        let mut s = schedule(Frequency::Daily, "2026-03-05", "02:30");
        s.interval = 3;
        assert_eq!(
            s.next(at("2026-03-05T07:30:00Z")),
            Ok(Some(at("2026-03-11T06:30:00Z")))
        );
        let s = schedule(Frequency::Daily, "2026-11-01", "01:30");
        assert_eq!(
            s.next(at("2026-11-01T05:30:00Z")),
            Ok(Some(at("2026-11-02T06:30:00Z")))
        );
        assert!(schedule(Frequency::Once, "2026-03-08", "02:30")
            .next(0)
            .is_err());
    }
}
