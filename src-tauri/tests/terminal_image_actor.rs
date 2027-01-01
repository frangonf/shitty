use std::time::Duration;

use bytes::Bytes;
use shitty_lib::engine::actor::{SessionTerminal, TerminalActor, TerminalEvent};
use shitty_lib::engine::snapshot::Snapshot;
use tokio::time::timeout;

async fn frame_ready(actor: &mut TerminalActor) {
    timeout(Duration::from_secs(2), async {
        loop {
            match actor.next_event().await.unwrap() {
                TerminalEvent::FrameReady => break,
                TerminalEvent::ShittyUiRevision => {}
                other => panic!("unexpected terminal event {other:?}"),
            }
        }
    })
    .await
    .expect("frame deadline");
}

#[tokio::test]
async fn enabling_images_sends_the_size_report_without_waiting_for_output() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();
    let report = b"\x1b[48;4;20;64;160t".to_vec();
    actor.resize(4, 20, 8, 16).await.unwrap();
    actor
        .feed(Bytes::from_static(b"\x1b[?2048h"))
        .await
        .unwrap();
    while actor.next_event().await.unwrap() != TerminalEvent::TransportWrite(report.clone()) {}
    actor.handle().graphics(true, None).await.unwrap();
    timeout(Duration::from_secs(2), async {
        while actor.next_event().await.unwrap() != TerminalEvent::TransportWrite(report.clone()) {}
    })
    .await
    .expect("size report deadline");
}

#[tokio::test]
async fn startup_fence_and_session_scoped_binary_pixels() {
    let mut actor = TerminalActor::spawn_with_token(
        20,
        4,
        100,
        SessionTerminal {
            token: "synthetic".into(),
            cell_width: 8,
            cell_height: 16,
            display: Default::default(),
        },
    )
    .unwrap();
    let handle = actor.handle();
    let other = TerminalActor::spawn(20, 4, 100).unwrap();
    handle.graphics(true, Some((8, 16))).await.unwrap();
    actor.feed(Bytes::from_static(
        b"\x1b7\x1b_Gi=4207,a=q,t=d,f=24,s=1,v=1;AAAA\x1b\\\x1b[c\x1b_Ga=T,i=7,f=24,s=1,v=1,c=2,r=1,q=2;/wAA\x1b\\"
    )).await.unwrap();
    let mut replies = Vec::new();
    while let Some(TerminalEvent::TransportWrite(bytes)) = actor.next_event().await {
        replies.extend(bytes);
    }
    assert!(replies.starts_with(b"\x1b_Gi=4207;OK\x1b\\\x1b[?"));
    assert!(replies.ends_with(b"c"));
    let snapshot = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    let image = snapshot.images[0];
    assert_eq!(image.pixel_width, 16);
    assert_eq!(
        handle.image(7, image.generation).await.unwrap().as_ref(),
        [255, 0, 0, 255]
    );
    assert!(
        other
            .handle()
            .image(7, image.generation)
            .await
            .unwrap()
            .is_empty()
    );
    handle.graphics(false, None).await.unwrap();
    assert!(handle.image(7, image.generation).await.unwrap().is_empty());
    let cleared = Snapshot::decode(&actor.frame().await.unwrap()).unwrap();
    assert!(cleared.images.is_empty());
    actor.close().await.unwrap();
    assert!(handle.image(7, image.generation).await.is_err());
    other.close().await.unwrap();
}

#[tokio::test]
async fn animation_notifies_once_per_pull_and_stops_after_opt_out() {
    let mut actor = TerminalActor::spawn(20, 4, 100).unwrap();
    let handle = actor.handle();
    handle.graphics(true, Some((8, 16))).await.unwrap();
    actor
        .feed(Bytes::from_static(
            b"\x1b_Ga=T,f=32,i=1,s=1,v=1,q=2;/wAA/w==\x1b\\\
          \x1b_Ga=f,f=32,i=1,s=1,v=1,z=30,q=2;AAD//w==\x1b\\\
          \x1b_Ga=a,i=1,r=1,z=25,q=2\x1b\\\
          \x1b_Ga=a,i=1,s=3,q=2\x1b\\",
        ))
        .await
        .unwrap();
    frame_ready(&mut actor).await;
    let red = Snapshot::decode(&actor.frame().await.unwrap())
        .unwrap()
        .images[0];
    assert_eq!(
        handle.image(1, red.generation).await.unwrap().as_ref(),
        [255, 0, 0, 255]
    );
    frame_ready(&mut actor).await;
    assert!(
        timeout(Duration::from_millis(100), actor.next_event())
            .await
            .is_err()
    );
    let blue = Snapshot::decode(&actor.frame().await.unwrap())
        .unwrap()
        .images[0];
    assert_eq!(
        handle.image(1, blue.generation).await.unwrap().as_ref(),
        [0, 0, 255, 255]
    );
    assert!(handle.image(1, red.generation).await.unwrap().is_empty());
    handle.graphics(false, None).await.unwrap();
    frame_ready(&mut actor).await;
    assert!(
        Snapshot::decode(&actor.frame().await.unwrap())
            .unwrap()
            .images
            .is_empty()
    );
    assert!(
        timeout(Duration::from_millis(100), actor.next_event())
            .await
            .is_err()
    );
    actor.close().await.unwrap();
}
