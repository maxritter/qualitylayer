//! Runtime switches are consumed by Bun before the embedded CLI starts.

use std::process::Command;

#[cfg(any(target_os = "linux", all(test, unix)))]
fn restore_host_paths(
    command: &mut Command,
    inherited: &[(std::ffi::OsString, std::ffi::OsString)],
) {
    use std::ffi::OsStr;
    use std::path::Path;

    let get = |key: &str| {
        inherited
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value)
    };
    let Some(appdir) = get("APPDIR").map(Path::new) else {
        return;
    };
    if !appdir.is_absolute()
        || appdir.parent().is_none()
        || get("APPIMAGE").is_none_or(|value| value.is_empty())
    {
        return;
    }
    for key in ["PATH", "LD_LIBRARY_PATH", "PYTHONPATH"] {
        let Some(value) = get(key) else { continue };
        let kept: Vec<_> = std::env::split_paths(value)
            .filter(|path| !path.starts_with(appdir))
            .collect();
        if kept.is_empty() {
            command.env_remove(key);
        } else if let Ok(value) = std::env::join_paths(kept) {
            command.env(key, value);
        }
    }
    if get("PYTHONHOME")
        .is_some_and(|value| std::env::split_paths(value).any(|path| path.starts_with(appdir)))
    {
        command.env_remove(OsStr::new("PYTHONHOME"));
    }
}

const SWITCHES: &[&str] = &[
    "BUN_OPTIONS",
    "BUN_BE_BUN",
    "BUN_INSPECT",
    "BUN_INSPECT_CONNECT_TO",
    "NODE_OPTIONS",
    "DYLD_INSERT_LIBRARIES",
    "LD_PRELOAD",
];

/// Keep the user's tool and proxy environment; remove code injection into this child.
pub fn protect(command: &mut Command) {
    if let Some(force) = std::env::var_os("FORCE_COLOR") {
        if std::env::var_os("NO_COLOR").is_some() {
            command.env_remove(if force.is_empty() {
                "FORCE_COLOR"
            } else {
                "NO_COLOR"
            });
        }
    }
    for name in SWITCHES {
        command.env_remove(name);
    }
    let inherited: Vec<_> = std::env::vars_os().collect();
    #[cfg(target_os = "linux")]
    restore_host_paths(command, &inherited);
    for (name, _) in inherited {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("BUN_JSC_")
        {
            command.env_remove(name);
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::ffi::{OsStr, OsString};

    fn fixture(values: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        values
            .iter()
            .map(|(key, value)| ((*key).into(), (*value).into()))
            .collect()
    }

    fn effective(values: &[(OsString, OsString)]) -> std::collections::HashMap<OsString, OsString> {
        let mut command = Command::new("unused");
        command.env_clear().envs(values.iter().cloned());
        restore_host_paths(&mut command, values);
        command
            .get_envs()
            .filter_map(|(key, value)| value.map(|value| (key.to_owned(), value.to_owned())))
            .collect()
    }

    #[test]
    fn appimage_children_keep_user_paths_and_configuration_without_bundle_runtime_paths() {
        let values = fixture(&[
            ("APPIMAGE", "/tmp/QualityLayer.AppImage"),
            ("APPDIR", "/tmp/ql-AppDir"),
            ("PATH", "/tmp/ql-AppDir/usr/bin:/home/person/bin:/usr/bin"),
            (
                "LD_LIBRARY_PATH",
                "/home/person/lib:/tmp/ql-AppDir/usr/lib:/tmp/ql-AppDir-other/lib",
            ),
            (
                "PYTHONPATH",
                "/tmp/ql-AppDir/usr/lib/python3:/home/person/modules",
            ),
            ("PYTHONHOME", "/tmp/ql-AppDir/usr"),
            ("HTTPS_PROXY", "http://synthetic-proxy"),
            ("ANTHROPIC_API_KEY", "synthetic-key"),
            ("CLAUDE_CONFIG_DIR", "/home/person/.custom-claude"),
        ]);
        let env = effective(&values);
        assert_eq!(
            env.get(OsStr::new("PATH")),
            Some(&OsString::from("/home/person/bin:/usr/bin"))
        );
        assert_eq!(
            env.get(OsStr::new("LD_LIBRARY_PATH")),
            Some(&OsString::from("/home/person/lib:/tmp/ql-AppDir-other/lib"))
        );
        assert_eq!(
            env.get(OsStr::new("PYTHONPATH")),
            Some(&OsString::from("/home/person/modules"))
        );
        assert!(!env.contains_key(OsStr::new("PYTHONHOME")));
        for key in ["HTTPS_PROXY", "ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR"] {
            assert_eq!(
                env.get(OsStr::new(key)),
                values
                    .iter()
                    .find(|(name, _)| name == key)
                    .map(|(_, value)| value)
            );
        }
    }

    #[test]
    fn ordinary_python_and_library_configuration_survives_without_appimage_contamination() {
        for marker in [None, Some("/tmp/QualityLayer.AppImage")] {
            let mut values = fixture(&[
                ("APPDIR", "/tmp/ql-AppDir"),
                ("PYTHONHOME", "/home/person/venv"),
                ("PYTHONPATH", "/home/person/modules"),
                ("LD_LIBRARY_PATH", "/home/person/lib"),
            ]);
            if let Some(value) = marker {
                values.push(("APPIMAGE".into(), value.into()));
            }
            let env = effective(&values);
            for (key, value) in &values {
                assert_eq!(env.get(key), Some(value));
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_real_python_child_loads_its_standard_library_after_appimage_cleanup() {
        let Some(python) = std::env::var_os("PATH").and_then(|path| {
            std::env::split_paths(&path)
                .map(|folder| folder.join("python3"))
                .find(|path| path.is_file())
        }) else {
            return;
        };
        let root = std::env::temp_dir().join(format!("ql-appimage-env-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let appdir = root.join("AppDir");
        let values = vec![
            (
                "APPIMAGE".into(),
                root.join("QualityLayer.AppImage").into_os_string(),
            ),
            ("APPDIR".into(), appdir.clone().into_os_string()),
            ("HOME".into(), root.clone().into_os_string()),
            ("PYTHONHOME".into(), appdir.join("usr").into_os_string()),
            (
                "PYTHONPATH".into(),
                appdir.join("usr/lib/python3").into_os_string(),
            ),
            (
                "LD_LIBRARY_PATH".into(),
                appdir.join("usr/lib").into_os_string(),
            ),
        ];
        let child = |clean| {
            let mut command = Command::new(&python);
            command
                .args(["-c", "import encodings; print('healthy')"])
                .env_clear()
                .envs(values.iter().cloned());
            if clean {
                restore_host_paths(&mut command, &values);
            }
            command.output().unwrap()
        };
        let poisoned = child(false);
        assert!(!poisoned.status.success());
        assert!(String::from_utf8_lossy(&poisoned.stderr).contains("encodings"));
        let clean = child(true);
        assert!(
            clean.status.success(),
            "{}",
            String::from_utf8_lossy(&clean.stderr)
        );
        assert_eq!(String::from_utf8_lossy(&clean.stdout).trim(), "healthy");
        std::fs::remove_dir_all(&root).unwrap();
    }
}
