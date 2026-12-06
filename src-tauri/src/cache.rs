use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::RwLock;

struct CacheEntry {
    value: Arc<[u8]>,
    expires_at: Instant,
    inserted_at: Instant,
}

#[derive(Default)]
struct CacheStorage {
    entries: HashMap<String, CacheEntry>,
    bytes: usize,
}

impl CacheStorage {
    fn remove(&mut self, key: &str) {
        if let Some(entry) = self.entries.remove(key) {
            self.bytes -= entry.value.len();
        }
    }
}

/// Thread-safe in-memory TTL cache for serialized JSON payloads.
pub struct TtlCache {
    max_entries: usize,
    max_bytes: usize,
    storage: RwLock<CacheStorage>,
}

impl TtlCache {
    pub fn new(max_entries: usize, max_bytes: usize) -> Self {
        Self {
            max_entries: max_entries.max(16),
            max_bytes,
            storage: RwLock::new(CacheStorage::default()),
        }
    }

    pub async fn get(&self, key: &str) -> Option<Arc<[u8]>> {
        {
            let guard = self.storage.read().await;
            let entry = guard.entries.get(key)?;
            if entry.expires_at > Instant::now() {
                return Some(entry.value.clone());
            }
        }
        let mut guard = self.storage.write().await;
        if guard
            .entries
            .get(key)
            .is_some_and(|entry| entry.expires_at <= Instant::now())
        {
            guard.remove(key);
        }
        None
    }

    pub async fn set(&self, key: String, value: &[u8], ttl: Duration) {
        if value.len() > self.max_bytes {
            return;
        }
        let now = Instant::now();
        let mut guard = self.storage.write().await;
        guard.remove(&key);
        let fits = |storage: &CacheStorage| {
            storage.entries.len() < self.max_entries
                && storage.bytes <= self.max_bytes - value.len()
        };
        if !fits(&guard) {
            guard.entries.retain(|_, entry| entry.expires_at > now);
            guard.bytes = guard.entries.values().map(|entry| entry.value.len()).sum();
        }
        while !fits(&guard) {
            let Some(oldest) = guard
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.inserted_at)
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            guard.remove(&oldest);
        }
        guard.bytes += value.len();
        guard.entries.insert(
            key,
            CacheEntry {
                value: Arc::from(value),
                expires_at: now + ttl,
                inserted_at: now,
            },
        );
    }

    pub async fn clear(&self) {
        *self.storage.write().await = CacheStorage::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cache_hit_and_clear() {
        let cache = TtlCache::new(16, 1024);
        let json = br#"{"a":1}"#;
        cache.set("k1".into(), json, Duration::from_secs(60)).await;
        assert_eq!(cache.get("k1").await.as_deref(), Some(json.as_slice()));
        cache.clear().await;
        assert_eq!(cache.get("k1").await, None);
    }

    #[tokio::test]
    async fn cache_expires_after_ttl() {
        let cache = TtlCache::new(16, 1024);
        cache
            .set("short".into(), b"true", Duration::from_millis(20))
            .await;
        tokio::time::sleep(Duration::from_millis(35)).await;
        assert_eq!(cache.get("short").await, None);
    }

    #[tokio::test]
    async fn cache_evicts_when_full() {
        let cache = TtlCache::new(16, 1024);
        for i in 0..20 {
            cache
                .set(format!("k{i}"), b"true", Duration::from_secs(60))
                .await;
        }
        assert!(cache.storage.read().await.entries.len() <= 16);
    }

    #[tokio::test]
    async fn keeps_serialized_payloads_within_the_byte_budget() {
        let cache = TtlCache::new(16, 10);
        let ttl = Duration::from_secs(60);
        cache.set("old".into(), b"[1,2]", ttl).await;
        cache.set("new".into(), b"[3,4,5]", ttl).await;
        cache.set("large".into(), b"[1,2,3,4,5,6]", ttl).await;
        assert!(cache.get("old").await.is_none());
        assert_eq!(
            cache.get("new").await.as_deref(),
            Some(b"[3,4,5]".as_slice())
        );
        assert!(cache.get("large").await.is_none());
        cache.set("new".into(), b"[]", ttl).await;
        assert_eq!(cache.storage.read().await.bytes, 2);
    }
}
