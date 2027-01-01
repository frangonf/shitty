use shitty_lib::engine::ghostty::{EngineEffect, GhosttyEngine, ViewportScroll};
use shitty_lib::engine::snapshot::Snapshot;

const PIXEL_QUERY: &[u8] = b"\x1b7\x1b_Gi=4207,a=q,t=d,f=24,s=1,v=1;AAAA\x1b\\\x1b[c";
const TGK_QUERY: &[u8] = b"\x1b_Ga=q,i=1,s=1,v=1;AAAA/w==\x1b\\";
const RED: &[u8] = b"\x1b_Ga=T,i=7,p=4,f=24,s=1,v=1,c=2,r=1,C=1,q=2;/wAA\x1b\\";
const BLUE: &[u8] = b"\x1b_Ga=T,i=7,p=4,f=32,s=1,v=1,c=2,r=1,C=1,q=2;AAD//w==\x1b\\";

fn enabled() -> GhosttyEngine {
    let mut engine = GhosttyEngine::new(8, 3, 1_000_000).unwrap();
    engine.resize(3, 8, 8, 16).unwrap();
    engine.set_graphics(true).unwrap();
    engine
}

fn replies(engine: &GhosttyEngine) -> Vec<u8> {
    let mut replies = Vec::new();
    for effect in engine.take_effects() {
        if let EngineEffect::PtyWrite(bytes) = effect {
            replies.extend(bytes);
        }
    }
    replies
}

#[test]
fn a_client_without_image_support_does_not_advertise_it() {
    let mut engine = GhosttyEngine::new(80, 24, 10_000).unwrap();
    engine.feed(PIXEL_QUERY);
    let reply = replies(&engine);
    assert!(
        reply.starts_with(b"\x1b[?"),
        "unexpected response: {reply:?}"
    );
    assert!(reply.ends_with(b"c"));
}

#[test]
fn feature_queries_are_ordered_quiet_and_do_not_disturb_chunks() {
    let input = b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1,q=2;/wAA\x1b\\\
        \x1b_Ga=q,i=20,e=T,f=100,N=1,U=1\x1b\\\
        \x1b_Ga=q,i=21,e=f,r=1,X=1\x1b\\\
        \x1b_Ga=q,i=22,e=T,f=24,o=z,N=0,U=0,C=0,Z=7\x1b\\\
        \x1b_Ga=q,i=23,e=T,f=100,q=1\x1b\\\
        \x1b_Ga=q,i=24,e=T,t=f,q=2\x1b\\\
        \x1b_Ga=q,i=25,e=f,q=2\x1b\\\
        \x1b_Ga=q,e=T,f=100\x1b\\\
        \x1b_Gm=0;/w==\x1b\\\x1b[5n";
    for split in [1, 2, 5, 17, input.len()] {
        let mut engine = enabled();
        for chunk in input.chunks(split) {
            engine.feed(chunk);
        }
        assert_eq!(
            replies(&engine),
            b"\x1b_Gi=20,e=T,f=100,N=1,U=1;OK\x1b\\\
              \x1b_Gi=21,e=f,r=1,X=1;OK\x1b\\\
              \x1b_Gi=22,e=T,o=z,f=24;OK\x1b\\\x1b[0n"
        );
        let p = engine.snapshot().unwrap().images[0];
        assert_eq!(
            engine.image(7, p.generation).unwrap().as_ref(),
            [255, 0, 0, 255]
        );
    }
}

#[test]
fn feature_queries_report_only_available_non_default_values_for_the_action() {
    let mut engine = enabled();
    for (fields, expected) in [
        ("e=t,t=f,f=32,N=2,S=8,O=1,C=1", ",e=t"),
        ("e=q,t=d,f=24,s=1,v=1", ",e=q,f=24,s=1,v=1"),
        (
            "e=T,f=100,s=4097,v=2,U=1,C=0,z=-2,N=1,m=1;ignored",
            ",e=T,f=100,v=2,N=1,U=1,z=-2",
        ),
        ("e=p,p=4,c=2,r=1025,X=0,H=-1,N=1", ",e=p,p=4,c=2,H=-1"),
        ("e=f,s=20000,N=1,X=2,Y=255", ",e=f,N=1,Y=255"),
        ("e=a,s=4,v=2,r=1,z=-3", ",e=a,v=2,r=1,z=-3"),
        ("e=c,r=2,c=1,x=5,w=7,C=1,U=1", ",e=c,r=2,c=1,x=5,w=7,C=1"),
        ("e=d,d=I,p=5,z=1", ",e=d,d=I,p=5,z=1"),
        ("e=d,d=a", ",e=d"),
        ("e=Z,p=7", ""),
    ] {
        engine.feed(format!("\x1b_Ga=q,i=7,{fields}\x1b\\").as_bytes());
        assert_eq!(
            String::from_utf8(replies(&engine)).unwrap(),
            format!("\x1b_Gi=7{expected};OK\x1b\\"),
            "{fields}"
        );
    }
    engine.feed(b"\x1b_Ga=q,i=7,I=4,e=T,q=1\x1b\\");
    assert!(replies(&engine).starts_with(b"\x1b_Gi=7;EINVAL"));
    engine.feed(b"\x1b_Ga=q,i=7,I=4,e=T,q=2\x1b\\");
    assert!(replies(&engine).is_empty());
    // The feature selector cannot be used with an executing action.
    engine.feed(b"\x1b_Ga=T,i=7,e=T,f=24,s=1,v=1,q=2;/wAA\x1b\\");
    assert!(engine.snapshot().unwrap().images.is_empty());
}

#[test]
fn quiet_flags_on_continuations_survive_interleaved_feature_queries() {
    let input = b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1;/wAA\x1b\\\
        \x1b_Ga=q,i=8,e=T,f=32,U=1,m=1;ignored\x1b\\\
        \x1b_Gm=0,q=2;/w==\x1b\\\x1b[5n";
    for split in [1, 5, input.len()] {
        let mut engine = enabled();
        for chunk in input.chunks(split) {
            engine.feed(chunk);
        }
        assert_eq!(replies(&engine), b"\x1b_Gi=8,e=T,U=1;OK\x1b\\\x1b[0n");
        let p = engine.snapshot().unwrap().images[0];
        assert_eq!(
            engine.image(7, p.generation).unwrap().as_ref(),
            [255, 0, 0, 255]
        );
        engine.feed(
            b"\x1b_Ga=f,i=7,s=1,v=1,r=1,X=1,m=1,q=0;AAD/\x1b\\\
            \x1b_Ga=f,m=1,q=1;\x1b\\\x1b_Ga=f,m=0;/w==\x1b\\",
        );
        assert!(replies(&engine).is_empty());
        let p = engine.snapshot().unwrap().images[0];
        assert_eq!(
            engine.image(7, p.generation).unwrap().as_ref(),
            [0, 0, 255, 255]
        );
    }
}

#[test]
fn embedded_or_cancelled_queries_never_reply() {
    let mut engine = enabled();
    for wrapper in [
        "\x1b]2;title \x1b_Ga=q,i=7,e=T,U=1\x1b\\\x07",
        "\x1b]2;Ü\x1b_Ga=q,i=7,e=T,U=1\x1b\\\x07",
        "\x1bPq\x1b_Ga=q,i=7,s=1,v=1;AAAA/w==\x1b\\\x1b\\",
        "\x1b^ignored\x1b_Ga=q,i=7,e=T\x1b\\\x1b\\",
        "\x1bXignored\x1b_Ga=q,i=7,e=T\x1b\\\x1b\\",
        "\x1b_ignored\x1b_Ga=q,i=7,e=T\x1b\\\x1b\\",
        "\x1bPtmux;\x1b\x1b[0m\x1b\x1b_Ga=q,i=7,e=f,r=1\x1b\x1b\\\x1b\x1b_Ga=q,i=8,s=1,v=1;AAAA/w==\x1b\x1b\\\x1b\\",
        "\x1bXGa=q,i=7,e=T,U=1\x1b\\",
        "\x1b_Ga=q,i=7,e=T,U=1\x18",
        "\x1b_Ga=q,i=7,e=T,U=1\x1b[0m",
    ] {
        for byte in wrapper.as_bytes() {
            engine.feed(&[*byte]);
        }
        assert!(replies(&engine).is_empty());
        engine.feed(TGK_QUERY);
        assert_eq!(replies(&engine), b"\x1b_Gi=1;OK\x1b\\");
    }
}

#[test]
fn graphics_inside_other_strings_cannot_create_images_or_hide_the_next_upload() {
    for &outer in b"^X_P]" {
        for end in [b"\x1b\\".as_slice(), b"\x9c", b"\x18"] {
            let mut engine = enabled();
            engine.feed(&[0x1b, outer]);
            engine.feed(b"ignored");
            engine.feed(RED);
            engine.feed(b"\x1b\\");
            assert!(engine.snapshot().unwrap().images.is_empty());
            engine.feed(&[0x1b, outer]);
            engine.feed(b"ignored");
            engine.feed(end);
            engine.feed(BLUE);
            assert_eq!(engine.snapshot().unwrap().images.len(), 1);
        }
    }
}

#[test]
fn direct_probes_reply_in_order_and_disabling_revokes_assets() {
    let mut engine = enabled();
    for byte in PIXEL_QUERY.iter().chain(TGK_QUERY) {
        engine.feed(&[*byte]);
    }
    let reply = replies(&engine);
    assert!(reply.starts_with(b"\x1b_Gi=4207;OK\x1b\\\x1b[?"));
    assert!(reply.ends_with(b"c\x1b_Gi=1;OK\x1b\\"));
    engine.feed(RED);
    let generation = engine.snapshot().unwrap().images[0].generation;
    engine.set_graphics(false).unwrap();
    assert!(engine.image(7, generation).is_none());
    engine.feed(TGK_QUERY);
    engine.feed(BLUE);
    assert!(replies(&engine).is_empty());
    engine.set_graphics(true).unwrap();
    assert!(engine.snapshot().unwrap().images.is_empty());
}

#[test]
fn snapshots_carry_identity_and_geometry_without_repeating_rgba() {
    let mut engine = enabled();
    engine.feed(b"\x1b[2;3H");
    engine.feed(RED);
    let mut red = engine.snapshot().unwrap();
    assert_eq!(red, Snapshot::decode(&red.encode()).unwrap());
    let mut mislabeled = red.encode();
    assert_eq!(&mislabeled[4..8], &2u32.to_le_bytes());
    mislabeled[4..8].copy_from_slice(&1u32.to_le_bytes());
    assert!(Snapshot::decode(&mislabeled).is_err());
    let place = red.images[0];
    assert_eq!((place.id, place.placement_id), (7, 4));
    assert_eq!((place.col, place.row), (2, 1));
    assert_eq!((red.cell_width, red.cell_height), (8, 16));
    assert_eq!((place.pixel_width, place.pixel_height), (16, 16));
    assert_eq!((place.width, place.height), (1, 1));
    assert_eq!(
        engine.image(7, place.generation).unwrap().as_ref(),
        [255, 0, 0, 255]
    );
    assert_eq!(engine.snapshot().unwrap().images, red.images);
    engine.feed(BLUE);
    let mut blue = engine.snapshot().unwrap();
    red.sequence = 0;
    blue.sequence = 0;
    assert_ne!(red.encode(), blue.encode());
    assert_ne!(blue.images[0].generation, place.generation);
    assert!(engine.image(7, place.generation).is_none());
    assert_eq!(
        engine.image(7, blue.images[0].generation).unwrap().as_ref(),
        [0, 0, 255, 255]
    );
    engine.feed(b"\x1b_Ga=d,d=I,i=7,q=2\x1b\\");
    assert!(engine.snapshot().unwrap().images.is_empty());
    assert!(engine.image(7, blue.images[0].generation).is_none());
}

#[test]
fn alternate_screen_and_history_resolve_the_visible_placement() {
    let mut engine = enabled();
    engine.feed(RED);
    let primary = engine.snapshot().unwrap().images;
    assert_eq!(primary.len(), 1);
    engine.feed(b"\x1b[?1049h");
    assert!(engine.snapshot().unwrap().images.is_empty());
    engine.feed(BLUE);
    assert_ne!(engine.snapshot().unwrap().images, primary);
    engine.feed(b"\x1b[?1049l");
    assert_eq!(engine.snapshot().unwrap().images, primary);
    engine.feed(b"\r\n\r\n\r\n");
    assert!(engine.snapshot().unwrap().images.is_empty());
    assert!(engine.scroll_viewport(ViewportScroll::Delta(-1)).unwrap());
    assert_eq!(engine.snapshot().unwrap().images, primary);
    engine.scroll_viewport(ViewportScroll::Bottom).unwrap();
    assert!(engine.snapshot().unwrap().images.is_empty());
}

#[test]
fn synchronized_snapshot_keeps_its_own_pixels() {
    let mut engine = enabled();
    engine.feed(b"\x1b[?2026h");
    engine.feed(RED);
    engine.feed(b"\x1b[?2026l\x1b[?2026h");
    engine.feed(BLUE);
    let generation = engine.snapshot().unwrap().images[0].generation;
    assert_eq!(
        engine.image(7, generation).unwrap().as_ref(),
        [255, 0, 0, 255]
    );
    engine.feed(b"\x1b[?2026l");
    let generation = engine.snapshot().unwrap().images[0].generation;
    assert_eq!(
        engine.image(7, generation).unwrap().as_ref(),
        [0, 0, 255, 255]
    );
}

#[test]
fn decodes_split_png_zlib_and_chunked_direct_payloads() {
    for (bytes, expected) in [
        (
            "a=T,i=7,f=100;iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAMAAAAoyzS7AAAAA1BMVEUAAACnej3aAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==",
            [0, 0, 0, 255],
        ),
        (
            "a=T,i=7,f=32,s=1,v=1,t=d,o=z;eJz7z8DwHwAE/wH/",
            [255, 0, 0, 255],
        ),
        (
            "a=T,i=7,f=32,s=1,v=1,m=1,t=d;/wAA\x1b\\\x1b_Gm=0;/w==",
            [255, 0, 0, 255],
        ),
    ] {
        let mut engine = enabled();
        for split in format!("\x1b_G{bytes}\x1b\\").as_bytes().chunks(3) {
            engine.feed(split);
        }
        let frame = engine.snapshot().unwrap();
        assert_eq!(frame.images.len(), 1);
        assert_eq!(
            engine
                .image(7, frame.images[0].generation)
                .unwrap()
                .as_ref(),
            expected
        );
    }
}

#[test]
fn placeholder_cells_use_ghostty_virtual_placement_geometry() {
    let mut engine = enabled();
    engine.feed(b"\x1b_Ga=T,t=d,f=24,i=1,p=1,s=1,v=2,U=1,c=2,r=1,q=2;////////\x1b\\");
    engine.feed("\x1b[2;4H\x1b[38;5;1;58;5;1m\u{10EEEE}\u{10EEEE}".as_bytes());
    let frame = engine.snapshot().unwrap();
    assert_eq!(frame.images.len(), 1);
    let placement = frame.images[0];
    assert_eq!((placement.row, placement.col, placement.z), (1, 3, -1));
    assert_eq!(placement.layer, 1);
    assert_eq!(placement.pixel_width, 8);
    assert!(frame.grapheme_at(11).unwrap().is_empty());
}

#[test]
fn multi_row_unicode_runs_can_each_sample_from_a_one_pixel_asset() {
    let mut engine = GhosttyEngine::new(80, 24, 10_000).unwrap();
    engine.resize(24, 80, 9, 18).unwrap();
    engine.set_graphics(true).unwrap();
    // A nonzero high ID byte is carried by the third diacritic in each
    // row's first cell. Continuation cells inherit the first cell's ID.
    engine.feed(b"\x1b_Ga=T,i=1787734102,p=1,f=24,s=1,v=1,c=8,r=4,U=1,q=1;/wAA\x1b\\");
    for row in ['\u{305}', '\u{30d}', '\u{30e}', '\u{310}'] {
        engine.feed(
            format!(
                "\x1b[38;2;142;168;86m\u{10eeee}{row}\u{305}\u{7f1}{}\x1b[39m\r\n",
                "\u{10eeee}".repeat(7)
            )
            .as_bytes(),
        );
    }
    let frame = engine.snapshot().unwrap();
    assert_eq!(frame.images.len(), 4);
    for p in &frame.images {
        assert_eq!(
            (p.source_x, p.source_y, p.source_width, p.source_height),
            (0, 0, 1, 1)
        );
        assert_eq!((p.pixel_width, p.pixel_height), (72, 18));
        assert_eq!(
            engine.image(p.id, p.generation).unwrap().as_ref(),
            [255, 0, 0, 255]
        );
    }
}

#[test]
fn primary_command_history_keeps_text_without_image_data_or_placeholder_marks() {
    let mut engine = GhosttyEngine::new(40, 8, 10_000).unwrap();
    engine.resize(8, 40, 8, 16).unwrap();
    engine.set_graphics(true).unwrap();
    engine.feed(b"\x1b]133;A\x07$ \x1b]133;B\x07show\x1b]133;C\x07\r\n");
    engine.feed(b"\x1b_Ga=T,t=d,f=24,i=1,p=1,s=1,v=1,U=1,c=1,r=1,q=2;////\x1b\\");
    engine.feed(
        "before\x1b[38;5;1;58;5;1m\u{10EEEE}\u{305}\u{305}\x1b[0mafter\r\n\x1b]133;D;0\x07"
            .as_bytes(),
    );
    let blocks = engine.completed_blocks();
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].command, "show");
    assert_eq!(blocks[0].output, ["before after"]);
    assert_eq!(blocks[0].exit_status, Some(0));
}

#[test]
fn frame_edits_and_composition_invalidate_visible_pixels() {
    let mut engine = enabled();
    engine.feed(b"\x1b_Ga=T,f=32,i=7,s=1,v=2,p=1,C=1,q=2;AAAAAAAAAAA=\x1b\\");
    let first = engine.snapshot().unwrap().images[0].generation;
    engine.feed(b"\x1b_Ga=f,f=32,i=7,r=1,X=1,x=0,y=0,s=1,v=1,o=z,t=d,q=2,m=1;eJz7z8Dw\x1b\\\x1b_Gm=0;HwAE/wH/\x1b\\");
    let edited = engine.snapshot().unwrap().images[0].generation;
    assert_ne!(first, edited);
    assert_eq!(
        engine.image(7, edited).unwrap().as_ref(),
        [255, 0, 0, 255, 0, 0, 0, 0]
    );
    engine.feed(b"\x1b_Ga=f,f=32,i=7,s=1,v=1,q=2;AAD//w==\x1b\\");
    engine.feed(b"\x1b_Ga=c,i=7,r=2,c=1,w=1,h=1,y=1,C=1,q=2\x1b\\");
    let composed = engine.snapshot().unwrap().images[0].generation;
    assert_ne!(edited, composed);
    assert_eq!(
        engine.image(7, composed).unwrap().as_ref(),
        [255, 0, 0, 255, 0, 0, 255, 255]
    );
}

#[test]
fn oversized_and_non_direct_uploads_cannot_gain_capabilities_or_swallow_text() {
    let mut engine = enabled();
    for medium in ["f", "t", "s"] {
        engine.feed(format!("\x1b_Ga=q,i=9,t={medium},s=1,v=1;AAAA/w==\x1b\\").as_bytes());
        assert!(!replies(&engine).windows(3).any(|word| word == b";OK"));
    }
    engine.feed(b"\x1b_Ga=T,i=9,f=32,s=5000,v=1,o=z;AAAA\x1b\\");
    engine.feed(b"\x1b_Ga=T,i=9,f=32,s=1,v=1;");
    engine.feed(&[b'A'; 65537]);
    engine.feed(TGK_QUERY);
    engine.feed(b"\x1b\\ok\x1b[6n");
    let frame = engine.snapshot().unwrap();
    assert!(frame.images.is_empty());
    assert_eq!(frame.grapheme_at(0).unwrap(), vec!['o']);
    assert_eq!(replies(&engine), b"\x1b[1;3R");
    engine.feed(BLUE);
    assert_eq!(engine.snapshot().unwrap().images.len(), 1);
}

#[test]
fn reply_flood_is_bounded_and_preserves_unrelated_queries() {
    let mut engine = enabled();
    engine.feed(&TGK_QUERY.repeat(2_000));
    engine.feed(b"\x1b[6n");
    let response = replies(&engine);
    assert!(response.len() < 8192);
    assert!(response.ends_with(b"\x1b[1;1R"));
    engine.feed(TGK_QUERY);
    assert_eq!(replies(&engine), b"\x1b_Gi=1;OK\x1b\\");
}

#[test]
fn disabled_remains_disabled_after_screen_switch_reset_and_interrupted_upload() {
    let mut engine = enabled();
    engine.feed(b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1;/wAA\x1b\\");
    engine.set_graphics(false).unwrap();
    for prefix in [b"\x1b[?1049h".as_slice(), b"\x1bc", b"\x1b[?1049l"] {
        engine.feed(prefix);
        engine.feed(TGK_QUERY);
        engine.feed(RED);
        assert!(replies(&engine).is_empty());
        assert!(engine.snapshot().unwrap().images.is_empty());
    }
    engine.set_graphics(true).unwrap();
    engine.feed(b"\x1b_Gm=0;/w==\x1b\\");
    assert!(engine.snapshot().unwrap().images.is_empty());
}

#[test]
fn a_chunked_image_appears_at_the_final_cursor_position() {
    let bytes = b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1;/wAA\x1b\\\
        \x1b[31m\x1b[2;3H\x1b[6n\x1b_Gm=0;/w==\x1b\\";
    for split in [1, 2, 7, bytes.len()] {
        let mut engine = enabled();
        for chunk in bytes.chunks(split) {
            engine.feed(chunk);
        }
        assert_eq!(replies(&engine), b"\x1b[2;3R\x1b_Gi=7;OK\x1b\\");
        let p = engine.snapshot().unwrap().images[0];
        assert_eq!((p.row, p.col), (1, 2));
    }
}

#[test]
fn tmux_redraws_preserve_direct_image_chunks_and_mouse_state() {
    // tmux restores the margins after resetting its rendition and mouse modes.
    // Some redraws restore the application's mouse modes in the same gap.
    let redraw = "\x1b(B\x1b[m\x1b[?12l\x1b[?25h\
        \x1b[?1006l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[1;1H\x1b[1;24r";
    let restore = "\x1b[?1006l\x1b[?1000l\x1b[?1002l\x1b[?1003l\
        \x1b[?1006h\x1b[?1000h\x1b[?1002h\x1b[?1003h";
    // Exactly 256 bytes before the next APC. Each gap gets its own budget.
    let limit = "\x1b[0m".repeat(64);
    let input = format!(
        "\x1b_Ga=T,i=7,f=24,s=64,v=64,C=1,m=1;{}\x1b\\{limit}\
         \x1b_Gm=1;{}\x1b\\{redraw}\x1b_Gm=1;{}\x1b\\{redraw}{restore}\
         \x1b_Gm=0;{}\x1b\\\x1b[?1003$p",
        "/wAA".repeat(1024),
        "AP8A".repeat(1024),
        "AAD/".repeat(1024),
        "AAAA".repeat(1024),
    );
    for split in [1, 2, 7, 4096, input.len()] {
        let mut engine = enabled();
        engine.resize(24, 80, 9, 18).unwrap();
        for bytes in input.as_bytes().chunks(split) {
            engine.feed(bytes);
        }
        assert_eq!(replies(&engine), b"\x1b_Gi=7;OK\x1b\\\x1b[?1003;1$y");
        let frame = engine.snapshot().unwrap();
        assert_eq!(frame.images.len(), 1);
        let rgba = engine.image(7, frame.images[0].generation).unwrap();
        assert_eq!(rgba.len(), 4 * 4096);
        for (i, band) in rgba.as_chunks::<4096>().0.iter().enumerate() {
            let color = match i {
                0 => [255, 0, 0, 255],
                1 => [0, 255, 0, 255],
                2 => [0, 0, 255, 255],
                _ => [0, 0, 0, 255],
            };
            assert!(band.as_chunks::<4>().0.iter().all(|pixel| *pixel == color));
        }
    }
}

#[test]
fn unrelated_modes_and_unbounded_redraws_abort_chunked_images() {
    let over_limit = "\x1b[0m".repeat(63) + "\x1b[31m";
    for gap in [
        b"\x1b(0".as_slice(),
        b"\x1b)B",
        b"\x1b[?1004h",
        b"\x1b[?25;1049h\x1b[?1049l",
        b"\x1b[?1003;25l",
        b"\x1b[1003h",
        b"\x1b[?1049r",
        b"\x1b[1;2;3r",
        b"\x1b[!p",
        b"\x1b(Btext",
        over_limit.as_bytes(),
    ] {
        for split in [1, gap.len()] {
            let mut engine = enabled();
            engine.feed(b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1;/wAA\x1b\\");
            for bytes in gap.chunks(split) {
                engine.feed(bytes);
            }
            engine.feed(b"\x1b_Gm=0;/w==\x1b\\");
            assert!(engine.snapshot().unwrap().images.is_empty(), "gap {gap:?}");
            engine.feed(RED);
            assert_eq!(engine.snapshot().unwrap().images.len(), 1);
        }
    }
}

#[test]
fn incomplete_upload_cannot_resurrect_after_reset_or_screen_exit() {
    for interruption in [
        b"\x1bc".as_slice(),
        b"\x1b[?1049h\x1b[?1049l",
        b"\x1b[?47h\x1b[?47l",
        b"_",
        b"\\",
        b"\x1b_Ga=f,m=1;\x1b\\",
    ] {
        let mut engine = enabled();
        engine.feed(b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1;/wAA\x1b\\");
        for byte in interruption {
            engine.feed(&[*byte]);
        }
        engine.feed(b"\x1b_Gm=0;/w==\x1b\\");
        assert!(engine.snapshot().unwrap().images.is_empty());
        engine.feed(RED);
        assert_eq!(engine.snapshot().unwrap().images.len(), 1);
    }
}

#[test]
fn malformed_metadata_and_oversized_dimensions_cannot_continue() {
    let mut engine = enabled();
    // Ghostty accepts up to 10000px per edge. The native renderer caps at 4096.
    let data = "AAAA".repeat(4097);
    engine.feed(format!("\x1b_Ga=T,i=7,f=24,s=4097,v=1;{data}\x1b\\").as_bytes());
    assert!(!replies(&engine).windows(3).any(|word| word == b";OK"));
    engine.feed(b"\x1b_Ga=T,i=7,f=32,s=1,v=1,m=1;/wAA\x1b\\");
    engine.feed(b"\x1b_Gm=0,m=1;/w==\x1b\\\x1b_Gm=0;/w==\x1b\\");
    assert!(engine.snapshot().unwrap().images.is_empty());
}

#[test]
fn large_valid_uploads_cross_wire_boundaries_without_bloating_frames() {
    let mut engine = enabled();
    let pixels = 256 * 128;
    for (i, chunk) in "AAAA".repeat(pixels).as_bytes().chunks(4096).enumerate() {
        let fields = if i == 0 {
            "a=T,i=7,f=24,s=256,v=128,C=1,q=2,"
        } else {
            ""
        };
        let more = u8::from((i + 1) * 4096 < pixels * 4);
        engine.feed(format!("\x1b_G{fields}m={more};").as_bytes());
        engine.feed(chunk);
        engine.feed(b"\x1b\\");
    }
    let frame = engine.snapshot().unwrap();
    assert_eq!(frame.images.len(), 1);
    assert_eq!(
        engine.image(7, frame.images[0].generation).unwrap().len(),
        pixels * 4
    );
    assert!(frame.encode().len() < 1024);
}

#[test]
fn a_header_only_first_chunk_starts_the_upload() {
    // chafa sends its header alone, then the pixels, then an empty last chunk.
    let input = b"\x1b_Ga=T,f=32,s=1,v=1,c=2,r=1,m=1,q=2\x1b\\\
        \x1b_Gm=1;/wAA\x1b\\\x1b_Gm=1;/w==\x1b\\\x1b_Gm=0\x1b\\";
    for split in [1, 5, input.len()] {
        let mut engine = enabled();
        for chunk in input.chunks(split) {
            engine.feed(chunk);
        }
        let frame = engine.snapshot().unwrap();
        assert_eq!(frame.images.len(), 1);
        let p = frame.images[0];
        assert_eq!((p.pixel_width, p.pixel_height), (16, 16));
        assert_eq!(
            engine.image(p.id, p.generation).unwrap().as_ref(),
            [255, 0, 0, 255]
        );
    }
}

#[test]
fn edits_to_an_existing_frame_never_exhaust_the_frame_budget() {
    let mut engine = enabled();
    engine.feed(b"\x1b_Ga=T,f=32,i=7,s=1,v=1,C=1,q=2;/wAA/w==\x1b\\");
    // The first command creates frame 2. The rest edit it in place.
    for _ in 0..1100 {
        engine.feed(b"\x1b_Ga=f,f=32,i=7,s=1,v=1,r=2,X=1,q=2;AAD//w==\x1b\\");
    }
    engine.feed(b"\x1b_Ga=a,i=7,c=2,q=2\x1b\\");
    let p = engine.snapshot().unwrap().images[0];
    assert_eq!(
        engine.image(7, p.generation).unwrap().as_ref(),
        [0, 0, 255, 255]
    );
    // Appending frames still reaches the ceiling.
    for _ in 0..1100 {
        engine.feed(b"\x1b_Ga=f,f=32,i=7,s=1,v=1,q=2;AAD//w==\x1b\\");
    }
    assert!(engine.snapshot().unwrap().images.is_empty());
}

#[test]
fn cleared_anonymous_uploads_cannot_evict_the_other_screen() {
    let mut engine = enabled();
    engine.feed(RED);
    engine.feed(b"\x1b[?1049h");
    for _ in 0..1024 {
        engine.feed(b"\x1b_Ga=T,C=1,f=24,s=1,v=1,q=2;AAAA\x1b\\\x1b_Ga=d,d=A,q=2\x1b\\");
    }
    engine.feed(BLUE);
    assert_eq!(engine.snapshot().unwrap().images.len(), 1);
    engine.feed(b"\x1b[?1049l");
    let primary = engine.snapshot().unwrap().images[0];
    assert_eq!(
        engine.image(7, primary.generation).unwrap().as_ref(),
        [255, 0, 0, 255]
    );
}

#[test]
fn tiny_images_are_also_bounded_and_eviction_recovers() {
    let mut engine = enabled();
    for id in 1..=1030 {
        engine.feed(format!("\x1b_Ga=t,f=24,i={id},s=1,v=1,q=2;AAAA\x1b\\").as_bytes());
    }
    engine.feed(b"\x1b_Ga=p,i=1,C=1,q=2\x1b\\");
    assert!(engine.snapshot().unwrap().images.is_empty());
    engine.feed(RED);
    assert_eq!(engine.snapshot().unwrap().images.len(), 1);
    for _ in 0..520 {
        engine.feed(b"\x1b_Ga=p,i=7,C=1,q=2\x1b\\");
    }
    assert!(engine.snapshot().unwrap().images.len() < 512);
    engine.feed(BLUE);
    assert_eq!(engine.snapshot().unwrap().images.len(), 1);
}
