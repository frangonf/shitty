use shitty_lib::osc::{OscObserver, SemanticEvent};

#[test]
fn observes_chunked_markers_without_rewriting_the_host_bytes() {
    let chunks: [&[u8]; 3] = [
        b"before\x1b]133;A;aid=prompt",
        b"-1\x1b\\$ \x1b]133;B\x07echo hi\x1b]133;C;aid=command\x07",
        b"\r\nhi\r\n\x1b]133;D;17;aid=command\x1b\\after",
    ];
    let expected = chunks.concat();
    let mut forwarded = Vec::new();
    let mut observer = OscObserver::new();
    let mut events = Vec::new();

    for chunk in chunks {
        forwarded.extend_from_slice(chunk);
        events.extend(observer.observe(chunk).into_iter().map(|event| event.event));
    }

    assert_eq!(forwarded, expected);
    assert_eq!(
        events,
        vec![
            SemanticEvent::PromptStart,
            SemanticEvent::PromptInput,
            SemanticEvent::CommandStart,
            SemanticEvent::CommandFinished {
                exit_status: Some(17),
            },
        ]
    );
}

#[test]
fn observes_continuation_prompt_boundaries() {
    let mut observer = OscObserver::new();

    let events = observer
        .observe(b"\x1b]133;P;k=c\x07> \x1b]133;B\x07\x1b]133;S;lines=2\x07")
        .into_iter()
        .map(|event| event.event)
        .collect::<Vec<_>>();

    assert_eq!(
        events,
        [
            SemanticEvent::ContinuationStart,
            SemanticEvent::PromptInput,
            SemanticEvent::InputLineCount { count: 2 },
        ]
    );
}

#[test]
fn drops_oversized_payloads_and_recovers_at_the_next_sequence() {
    let mut observer = OscObserver::new();
    let mut bytes = b"\x1b]133;".to_vec();
    bytes.extend(std::iter::repeat_n(b'x', 8 * 1024));
    bytes.extend_from_slice(b"\x07ignored\x1b]133;D;9\x07");

    let seen = observer.observe(&bytes);

    assert_eq!(seen.len(), 1);
    assert_eq!(
        seen[0].event,
        SemanticEvent::CommandFinished {
            exit_status: Some(9)
        }
    );
    assert_eq!(seen[0].end, bytes.len());
}
