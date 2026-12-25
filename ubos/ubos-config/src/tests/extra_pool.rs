// Copyright (C) 2026  SerpentX
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

//! `SerpentX`: pool 4, kept under a key of its own beside the stock
//! three-entry list.

use super::*;
use crate::{ConfigUpdate, LoadError, POOL_SLOTS, PoolEntry, ProtocolKind};
use rusty_fork::rusty_fork_test;

fn sv1(host: &str, weight: u32) -> PoolEntry {
    PoolEntry {
        host: heapless::String::try_from(host).expect("host fits"),
        port: 3333,
        user: heapless::String::try_from("worker").expect("user fits"),
        protocol: ProtocolKind::Sv1 { password: None },
        weight,
    }
}

#[test]
fn record_round_trips() {
    for record in [
        ExtraPool { entry: None },
        ExtraPool {
            entry: Some(sv1("pool4.example", 25)),
        },
    ] {
        let mut buffer = [0u8; EXTRA_POOL_BUFFER_SIZE];
        let length = record.encode(&mut buffer).expect("fits");
        assert_eq!(
            ExtraPool::decode::<()>(&buffer[..length]).expect("decodes"),
            record
        );
    }
}

#[test]
fn a_record_of_another_schema_is_ignored() {
    let mut buffer = [0u8; EXTRA_POOL_BUFFER_SIZE];
    let length = ExtraPool {
        entry: Some(sv1("pool4.example", 25)),
    }
    .encode(&mut buffer)
    .expect("fits");
    buffer[0] ^= 0xFF;
    assert!(matches!(
        ExtraPool::decode::<()>(&buffer[..length]),
        Err(LoadError::SchemaMismatch { .. })
    ));
}

#[test]
fn an_invalid_entry_names_pool_4() {
    let mut entry = sv1("", 25);
    assert_eq!(
        ExtraPool {
            entry: Some(entry.clone())
        }
        .validate(),
        Err("pool 4: host must not be empty")
    );
    entry.host = heapless::String::try_from("pool4.example").expect("fits");
    entry.port = 0;
    assert_eq!(
        ExtraPool { entry: Some(entry) }.validate(),
        Err("pool 4: port must be greater than 0")
    );
    assert_eq!(ExtraPool { entry: None }.validate(), Ok(()));
}

#[test]
fn update_json_without_extra_pool_leaves_it() {
    let (update, _) = serde_json_core::de::from_slice::<ConfigUpdate>(b"{}").expect("parses");
    assert!(update.extra_pool.is_none());
}

#[test]
fn update_json_with_empty_extra_pool_clears_it() {
    let (update, _) =
        serde_json_core::de::from_slice::<ConfigUpdate>(br#"{"extra_pool":[]}"#).expect("parses");
    assert_eq!(update.extra_pool.as_ref().map(|extra| extra.len()), Some(0));
}

#[test]
fn update_json_with_one_entry_sets_it() {
    let body = br#"{"extra_pool":[{"host":"pool4.example","port":3333,"user":"worker","protocol":{"Sv1":{"password":null}},"weight":25}]}"#;
    let (update, _) = serde_json_core::de::from_slice::<ConfigUpdate>(body).expect("parses");
    let extra = update.extra_pool.expect("present");
    assert_eq!(extra.first(), Some(&sv1("pool4.example", 25)));
}

#[test]
fn pool_slots_is_four_with_fee_off() {
    assert_eq!(POOL_SLOTS, 4);
    assert_eq!(EXTRA_POOL_SLOT, 3);
}

#[test]
fn the_largest_entry_fits_the_buffer() {
    let long = "a".repeat(crate::NAME_CAPACITY);
    let entry = PoolEntry {
        host: heapless::String::try_from(long.as_str()).expect("fits"),
        port: u16::MAX,
        user: heapless::String::try_from(long.as_str()).expect("fits"),
        protocol: ProtocolKind::Sv1 {
            password: Some(heapless::String::try_from("p".repeat(128).as_str()).expect("fits")),
        },
        weight: crate::MAX_POOL_WEIGHT,
    };
    let mut buffer = [0u8; EXTRA_POOL_BUFFER_SIZE];
    assert!(ExtraPool { entry: Some(entry) }.encode(&mut buffer).is_ok());
}

rusty_fork_test! {
    #[test]
    fn slot_3_and_the_view_carry_pool_4() {
        if crate::DEVFEE {
            return;
        }
        let (runner, handle) = crate::Handle::take();
        runner.publish(crate::tests_fixture::default_config());
        let entry = sv1("pool4.example", 25);
        publish(Some(entry.clone()));
        assert_eq!(embassy_futures::block_on(handle.pool_slot(EXTRA_POOL_SLOT)), Some(entry.clone()));
        let view = embassy_futures::block_on(handle.view());
        assert_eq!(view.extra_pool.as_ref().and_then(|extra| extra.first()), Some(&entry));
        publish(None);
        assert_eq!(embassy_futures::block_on(handle.pool_slot(EXTRA_POOL_SLOT)), None);
        let view = embassy_futures::block_on(handle.view());
        assert_eq!(view.extra_pool.map(|extra| extra.len()), Some(0));
    }
}
