//! Fixed synthetic native frames for scripts/smoke-terminal-images.ts.
//! No terminal, files or host input are read.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use shitty_lib::engine::ghostty::GhosttyEngine;

fn capture(engine: &mut GhosttyEngine, label: &str, data: &[u8]) -> Value {
    for chunk in data.chunks(7) {
        engine.feed(chunk);
    }
    let frame = engine.snapshot().unwrap();
    let mut assets = serde_json::Map::new();
    for p in &frame.images {
        let rgba = engine.image(p.id, p.generation).unwrap();
        assets.insert(
            format!("{}:{}", p.id, p.generation),
            json!(STANDARD.encode(rgba)),
        );
    }
    json!({ "label": label, "grid": STANDARD.encode(frame.encode()), "assets": assets })
}

fn main() {
    let mut engine = GhosttyEngine::new(8, 4, 10_000).unwrap();
    engine.resize(4, 8, 8, 16).unwrap();
    engine.set_graphics(true).unwrap();
    let mut frames = Vec::new();
    for (name, data) in [
        ("blank", "\x1b[?25l"),
        (
            "red",
            "\x1b_Ga=T,i=7,f=32,s=1,v=1,c=2,r=2,C=1,q=2,m=1;/wAA\x1b\\\x1b_Gm=0;/w==\x1b\\",
        ),
        ("unchanged", "\x1b[4;6Hok"),
        (
            "edit",
            "\x1b_Ga=f,i=7,f=32,s=1,v=1,r=1,X=1,q=2;AAD//w==\x1b\\",
        ),
        (
            "copy",
            "\x1b_Ga=f,i=7,f=32,s=1,v=1,q=2;AP8A/w==\x1b\\\x1b_Ga=c,i=7,r=2,c=1,C=1,q=2\x1b\\",
        ),
        (
            "alternate",
            "\x1b[?1049h\x1b[?25l\x1b[H\x1b_Ga=T,i=7,f=24,s=1,v=1,c=1,r=1,C=1,q=2;/wD/\x1b\\",
        ),
        ("restore", "\x1b[?1049l"),
        ("deleted", "\x1b_Ga=d,i=7,d=I,q=2\x1b\\"),
        (
            "behind",
            "\x1b[H\x1b[48;2;0;0;255m \x1b[0m\x1b[H\x1b_Ga=T,i=8,f=24,s=1,v=1,c=1,r=1,C=1,z=-1073741825,q=2;/wAA\x1b\\",
        ),
        (
            "middle",
            "\x1b_Ga=T,i=9,f=24,s=1,v=1,c=1,r=1,C=1,z=-1,q=2;//8A\x1b\\",
        ),
        (
            "alpha",
            "\x1b_Ga=T,i=10,f=32,s=1,v=1,c=1,r=1,C=1,z=1,q=2;/wAAgA==\x1b\\",
        ),
    ] {
        frames.push(capture(&mut engine, name, data.as_bytes()));
    }

    let mut virtual_image = String::from(
        "\x1b_Ga=d,d=A,q=2\x1b\\\x1b[2J\x1b[H\x1b_Ga=T,i=1,p=1,f=24,s=1,v=1,c=8,r=4,U=1,q=2;/wD/\x1b\\",
    );
    for (i, mark) in ['\u{305}', '\u{30d}', '\u{30e}', '\u{310}']
        .iter()
        .enumerate()
    {
        virtual_image.push_str(&format!(
            "\x1b[{};1H\x1b[38;5;1;58;5;1m\u{10eeee}{mark}\u{305}{}\x1b[0m",
            i + 1,
            "\u{10eeee}".repeat(7)
        ));
    }
    frames.push(capture(&mut engine, "virtual", virtual_image.as_bytes()));
    engine.set_graphics(false).unwrap();
    frames.push(capture(&mut engine, "disabled", b""));
    println!("{}", Value::Array(frames));
}
