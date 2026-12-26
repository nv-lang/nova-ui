use serde::{Deserialize, Deserializer, Serialize};
use std::io::{self, BufRead};

fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Patch {
    #[serde(
        default,
        alias = "title",
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    task_title: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    note: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    progress: Option<u8>,
}

fn main() {
    for line in io::stdin().lock().lines() {
        let data = serde_json::from_str::<Patch>(&line.unwrap())
            .ok()
            .filter(|patch| {
                patch.progress.is_none_or(|p| p <= 100)
                    && patch
                        .task_title
                        .as_ref()
                        .is_none_or(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 160)
            });
        println!("{}", serde_json::to_string(&data).unwrap());
    }
}
