use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::RwLock;

struct CacheEntry {
    value: Value,
    expires_at: Instant,
    inserted_at: Instant,
}

/// Thread-safe in-memory TTL cache for serialized JSON payloads.
pub struct TtlCache {
    max_entries: usize,
    entries: RwLock<HashMap<String, CacheEntry>>,
}

impl TtlCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            max_entries: max_entries.max(16),
            entries: RwLock::new(HashMap::new()),
        }
    }

    pub async fn get(&self, key: &str) -> Option<Value> {
        let now = Instant::now();
        {
            let guard = self.entries.read().await;
            if let Some(entry) = guard.get(key) {
                if entry.expires_at > now {
                    return Some(entry.value.clone());
                }
            } else {
                return None;
            }
        }
        // Remove expired entry lazily
        let mut guard = self.entries.write().await;
        if let Some(entry) = guard.get(key) {
            if entry.expires_at <= Instant::now() {
                guard.remove(key);
            }
        }
        None
    }

    pub async fn set(&self, key: String, value: Value, ttl: Duration) {
        let now = Instant::now();
        let mut guard = self.entries.write().await;

        if guard.len() >= self.max_entries && !guard.contains_key(&key) {
            // Drop expired entries first
            guard.retain(|_, v| v.expires_at > now);
            // If still at capacity, remove oldest inserted entry
            if guard.len() >= self.max_entries {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, v)| v.inserted_at)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                }
            }
        }

        guard.insert(
            key,
            CacheEntry {
                value,
                expires_at: now + ttl,
                inserted_at: now,
            },
        );
    }

    pub async fn clear(&self) {
        self.entries.write().await.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn cache_hit_and_clear() {
        let cache = TtlCache::new(16);
        cache
            .set("k1".into(), json!({"a": 1}), Duration::from_secs(60))
            .await;
        assert_eq!(cache.get("k1").await, Some(json!({"a": 1})));
        cache.clear().await;
        assert_eq!(cache.get("k1").await, None);
    }

    #[tokio::test]
    async fn cache_expires_after_ttl() {
        let cache = TtlCache::new(16);
        cache
            .set("short".into(), json!(true), Duration::from_millis(20))
            .await;
        tokio::time::sleep(Duration::from_millis(35)).await;
        assert_eq!(cache.get("short").await, None);
    }

    #[tokio::test]
    async fn cache_evicts_when_full() {
        let cache = TtlCache::new(16);
        for i in 0..20 {
            cache
                .set(format!("k{i}"), json!(i), Duration::from_secs(60))
                .await;
        }
        let guard = cache.entries.read().await;
        assert!(guard.len() <= 16);
    }
}
