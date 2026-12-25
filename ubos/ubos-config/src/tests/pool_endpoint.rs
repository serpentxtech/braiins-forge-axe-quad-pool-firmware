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

//! `SerpentX`: which pool edits need a new session. A weight-only edit
//! keeps the connection; anything the pool sees does not.

use super::*;

fn sv1(host: &str, port: u16, user: &str, password: Option<&str>, weight: u32) -> PoolEntry {
    PoolEntry {
        host: heapless::String::try_from(host).expect("host fits"),
        port,
        user: heapless::String::try_from(user).expect("user fits"),
        protocol: ProtocolKind::Sv1 {
            password: password.map(|p| heapless::String::try_from(p).expect("password fits")),
        },
        weight,
    }
}

#[test]
fn weight_only_change_keeps_the_endpoint() {
    let a = sv1("pool.example", 3333, "worker", None, 0);
    let b = sv1("pool.example", 3333, "worker", None, 60);
    assert!(a.same_endpoint(&b));
}

#[test]
fn password_change_is_a_new_endpoint() {
    let a = sv1("pool.example", 3333, "worker", None, 50);
    let b = sv1("pool.example", 3333, "worker", Some("x"), 50);
    assert!(!a.same_endpoint(&b));
}

#[test]
fn protocol_change_is_a_new_endpoint() {
    let a = sv1("pool.example", 3333, "worker", None, 50);
    let mut b = a.clone();
    b.protocol = ProtocolKind::Sv2 { pool_pubkey: None };
    assert!(!a.same_endpoint(&b));
}

#[test]
fn host_or_port_or_user_change_is_a_new_endpoint() {
    let a = sv1("pool.example", 3333, "worker", None, 50);
    assert!(!a.same_endpoint(&sv1("other.example", 3333, "worker", None, 50)));
    assert!(!a.same_endpoint(&sv1("pool.example", 3334, "worker", None, 50)));
    assert!(!a.same_endpoint(&sv1("pool.example", 3333, "worker2", None, 50)));
}
