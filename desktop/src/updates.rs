use polar::session::Sessions;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};

const MAX_BYTES: u64 = 256 * 1024 * 1024;
const REPO: &str = "Wondermove-Inc/polar";
const CURRENT: &str = env!("CARGO_PKG_VERSION");

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    digest: Option<String>,
}
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}
#[derive(Clone, PartialEq, Debug)]
struct Installer {
    version: Version,
    name: String,
    size: u64,
    hash: String,
}
#[derive(Default)]
pub struct Updates(Mutex<Option<Installer>>);
#[derive(Serialize)]
pub struct UpdateInfo {
    current: &'static str,
    available: Option<String>,
}

fn suffix() -> Result<&'static str, &'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Ok("windows-x64-setup.exe"),
        ("linux", "x86_64") => Ok("linux-x64.deb"),
        ("macos", "aarch64") => Ok("macos-arm64.dmg"),
        _ => Err("installer"),
    }
}

fn select(
    releases: &[Release],
    current: &Version,
    suffix: &str,
) -> Result<Option<Installer>, &'static str> {
    let newest = releases
        .iter()
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.strip_prefix('v')?).ok()?;
            let stable = version.pre.is_empty();
            if release.draft
                || release.prerelease == stable
                || !version.build.is_empty()
                || !version.cmp_precedence(current).is_gt()
            {
                return None;
            }
            if !stable
                && (current.pre.is_empty()
                    || version
                        .pre
                        .as_str()
                        .strip_prefix("rc.")?
                        .parse::<u64>()
                        .is_err())
            {
                return None;
            }
            Some((version, release))
        })
        .max_by(|a, b| a.0.cmp(&b.0));
    let Some((version, release)) = newest else {
        return Ok(None);
    };
    let name = format!("Polar-{version}-{suffix}");
    let asset = release
        .assets
        .iter()
        .find(|a| a.name == name)
        .ok_or("integrity")?;
    let hash = asset
        .digest
        .as_deref()
        .and_then(|s| s.strip_prefix("sha256:"))
        .ok_or("integrity")?;
    if hash.len() != 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        || !(1..=MAX_BYTES).contains(&asset.size)
    {
        return Err("integrity");
    }
    Ok(Some(Installer {
        version,
        name,
        size: asset.size,
        hash: hash.to_ascii_lowercase(),
    }))
}

fn latest(current: &Version) -> Result<Option<Installer>, &'static str> {
    let suffix = suffix()?;
    let mut releases = Vec::new();
    // Digests come from the authenticated HTTPS API, never from the downloaded package itself.
    for page in 1..=10 {
        let url = format!("https://api.github.com/repos/{REPO}/releases?per_page=100&page={page}");
        let bytes =
            polar_desktop::pictures::download(&url, 4 * 1024 * 1024).map_err(|_| "network")?;
        let batch: Vec<Release> = serde_json::from_slice(&bytes).map_err(|_| "network")?;
        let last = batch.len() < 100;
        releases.extend(batch);
        if last {
            return select(&releases, current, suffix);
        }
    }
    Err("network")
}

fn trusted_asset_redirect(location: &str) -> bool {
    url::Url::parse(location).is_ok_and(|url| {
        url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && matches!(
                url.host_str(),
                Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com")
            )
    })
}

fn copy_verified(
    mut input: impl Read,
    mut out: impl Write,
    offer: &Installer,
) -> Result<(), &'static str> {
    let mut hash = Sha256::new();
    let mut buf = [0u8; 32768];
    let mut size = 0u64;
    loop {
        let count = input.read(&mut buf).map_err(|_| "network")?;
        if count == 0 {
            break;
        }
        size += count as u64;
        if size > offer.size {
            return Err("integrity");
        }
        hash.update(&buf[..count]);
        out.write_all(&buf[..count]).map_err(|_| "installer")?;
    }
    if size != offer.size || format!("{:x}", hash.finalize()) != offer.hash {
        return Err("integrity");
    }
    out.flush().map_err(|_| "installer")
}

fn staged(offer: &Installer, cache: &Path) -> Result<PathBuf, &'static str> {
    static AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
        ureq::Agent::config_builder()
            .max_redirects(0)
            .https_only(true)
            .timeout_global(Some(Duration::from_secs(120)))
            .build()
            .into()
    });
    let url = format!(
        "https://github.com/{REPO}/releases/download/v{}/{}",
        offer.version, offer.name
    );
    let get = |url: &str| {
        AGENT
            .get(url)
            .header("User-Agent", "Polar updater")
            .call()
            .map_err(|_| "network")
    };
    let mut response = get(&url)?;
    if response.status().is_redirection() {
        let location = response
            .headers()
            .get("location")
            .and_then(|h| h.to_str().ok())
            .ok_or("network")?;
        if !trusted_asset_redirect(location) {
            return Err("integrity");
        }
        response = get(location)?;
    }
    if response.status() != 200 {
        return Err("network");
    }
    let dir = cache.join("updates");
    fs::create_dir_all(&dir).map_err(|_| "installer")?;
    let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|_| "installer")?;
    copy_verified(response.into_body().into_reader(), &mut tmp, offer)?;
    tmp.as_file().sync_all().map_err(|_| "installer")?;
    let path = dir.join(&offer.name);
    tmp.persist(&path).map_err(|_| "installer")?;
    // Retain the verified package while the OS installer opens it; prune older Polar packages only.
    if let Ok(entries) = fs::read_dir(&dir) {
        for item in entries.flatten() {
            let name = item.file_name();
            let Some(old) = name
                .to_str()
                .and_then(|s| s.strip_prefix("Polar-"))
                .and_then(|s| s.strip_suffix(suffix().ok()?))
                .and_then(|s| s.strip_suffix('-'))
                .and_then(|s| Version::parse(s).ok())
            else {
                continue;
            };
            if old < offer.version {
                let _ = fs::remove_file(item.path());
            }
        }
    }
    Ok(path)
}

fn open_installer(path: &Path) -> Result<(), &'static str> {
    #[cfg(windows)]
    {
        Command::new(path)
            .arg("/POLARUPDATE")
            .arg(format!("/WAITPID={}", std::process::id()))
            .spawn()
            .map(|_| ())
            .map_err(|_| "installer")
    }
    #[cfg(not(windows))]
    {
        #[cfg(target_os = "linux")]
        let mut command = {
            let mut c = Command::new("gio");
            c.arg("open");
            c
        };
        #[cfg(target_os = "macos")]
        let mut command = Command::new("/usr/bin/open");
        let status = command.arg(path).status().map_err(|_| "installer")?;
        if status.success() {
            Ok(())
        } else {
            Err("installer")
        }
    }
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let offer = latest(&Version::parse(CURRENT).expect("Cargo version"))?;
        let available = offer.as_ref().map(|s| s.version.to_string());
        *app.state::<Updates>().0.lock().unwrap() = offer;
        Ok(UpdateInfo {
            current: CURRENT,
            available,
        })
    })
    .await
    .map_err(|_| "network")?
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let sessions = app.state::<Sessions>();
        let _guard = sessions.start_update()?;
        let offer = app
            .state::<Updates>()
            .0
            .lock()
            .unwrap()
            .clone()
            .filter(|offer| offer.version.to_string() == version)
            .ok_or("changed")?;
        if latest(&Version::parse(CURRENT).expect("Cargo version"))?.as_ref() != Some(&offer) {
            return Err("changed".into());
        }
        let path = staged(
            &offer,
            &app.path().app_cache_dir().map_err(|_| "installer")?,
        )?;
        open_installer(&path)?;
        #[cfg(windows)]
        {
            // The installer waits for this process to exit. No new game may start during shutdown.
            std::mem::forget(_guard);
            app.exit(0);
        }
        Ok(())
    })
    .await
    .map_err(|_| "installer")?
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str, draft: bool) -> Release {
        let version = tag.trim_start_matches('v');
        serde_json::from_value(json!({
            "tag_name": tag, "draft": draft, "prerelease": tag.contains("-"),
            "assets": [{"name": format!("Polar-{version}-linux-x64.deb"), "size": 3,
              "digest": "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}]
        }))
        .unwrap()
    }

    #[test]
    fn chooses_only_a_newer_supported_release_on_this_channel() {
        let current = Version::parse("1.0.0-rc.9").unwrap();
        let releases = vec![
            release("v1.0.0-rc.10", false),
            release("v20.0.0", true),
            release("v1.0.0-rc.8", false),
            release("v2.0.0-beta.1", false),
        ];
        let offer = select(&releases, &current, "linux-x64.deb")
            .unwrap()
            .unwrap();
        assert_eq!(offer.version.to_string(), "1.0.0-rc.10");
        assert!(
            select(
                &releases,
                &Version::parse("0.9.0").unwrap(),
                "linux-x64.deb"
            )
            .unwrap()
            .is_none()
        );
        let stable = [release("v1.0.0", false)];
        assert_eq!(
            select(&stable, &current, "linux-x64.deb")
                .unwrap()
                .unwrap()
                .version
                .to_string(),
            "1.0.0"
        );
        assert!(
            select(&stable, &Version::parse("1.0.0").unwrap(), "linux-x64.deb")
                .unwrap()
                .is_none()
        );
        assert!(select(&stable, &current, "windows-x64-setup.exe").is_err());
    }

    #[test]
    fn rejects_missing_or_corrupt_digest_and_unexpected_length() {
        let current = Version::parse("0.9.0").unwrap();
        let mut records = [release("v1.0.0", false)];
        let offer = select(&records, &current, "linux-x64.deb")
            .unwrap()
            .unwrap();
        for bytes in [b"bad".as_slice(), b"abcd", b"ab"] {
            assert_eq!(
                copy_verified(bytes, &mut Vec::new(), &offer),
                Err("integrity")
            );
        }
        let mut out = Vec::new();
        copy_verified(b"abc".as_slice(), &mut out, &offer).unwrap();
        assert_eq!(out, b"abc");
        records[0].assets[0].digest = None;
        assert!(select(&records, &current, "linux-x64.deb").is_err());
    }

    #[test]
    #[ignore = "uses the public Polar release API and downloads the native installer"]
    fn verifies_a_public_polar_installer() {
        let offer = latest(&Version::parse("0.0.0-rc.1").unwrap())
            .unwrap()
            .expect("a published release");
        let dir = tempfile::tempdir().unwrap();
        let path = staged(&offer, dir.path()).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), offer.size);
        println!("Verified {} ({} bytes)", offer.name, offer.size);
    }

    #[test]
    fn accepts_only_https_redirects_to_github_release_storage() {
        assert!(trusted_asset_redirect(
            "https://release-assets.githubusercontent.com/github-production-release-asset/test?a=1"
        ));
        for bad in [
            "http://release-assets.githubusercontent.com/x",
            "https://release-assets.githubusercontent.com.evil.test/x",
            "https://evil.test/x",
            "https://release-assets.githubusercontent.com:444/x",
            "https://user@release-assets.githubusercontent.com/x",
        ] {
            assert!(!trusted_asset_redirect(bad));
        }
    }
}
