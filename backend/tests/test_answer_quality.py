from app.core.answer_quality import final_answer, is_document_review, verified_calculations


def test_computes_durations_for_independent_records():
    source = (
        "Transfer A\nSubmitted: 06:30:00\nAccepted: 06:31:00\nCompleted: 06:33:00\n\n"
        "Transfer B\nSubmitted: 07:30:00\nAccepted: 07:35:00\nCompleted: 07:37:00"
    )
    result = verified_calculations("How long did each transfer spend in each stage?", source)
    assert "Transfer A: Submitted to Accepted = 1 minute" in result
    assert "Transfer B: Submitted to Accepted = 5 minutes" in result
    assert "Submitted to Accepted: 4 minutes longer" in result
    assert "Accepted to Completed: unchanged" in result


def test_declines_to_guess_a_rollover_or_calculate_unasked_totals():
    source = "Run X\nStarted: 23:55:00\nCompleted: 00:10:00"
    assert not verified_calculations("How long did it run?", source)
    assert not verified_calculations("Summarize the report.", "There were 21 failures in 140 requests.")


def test_rates_and_percentage_points():
    assert verified_calculations("Calculate the rate for 21 failures out of 140 requests.") == (
        "- 21 failures out of 140 requests = 15%."
    )
    result = verified_calculations("Compare the increase from 2% to 5%.")
    assert "change of 3 percentage points" in result and "Relative change 150%" in result
    assert "Relative change" not in verified_calculations("Compare the increase from 0% to 1%.")


def test_diagnostic_reply_keeps_calculations_and_drops_unrequested_actions():
    draft = (
        "The wait increased. The cause is unknown.\n"
        "1. Compare enqueue counts.\n2. Mitigate by rolling back the release.\n\n"
        "**Conditional mitigation** Roll back.\n\n**Missing evidence** Worker slots."
    )
    result = final_answer(draft, "- Wait: 20 seconds.", keep_actions=False)
    assert "Wait: 20 seconds" in result
    assert "Compare enqueue counts" in result and "Worker slots" in result
    assert "rolling back" not in result and "Roll back" not in result


def test_review_still_runs_incident_analysis_when_requested():
    document = "A service was degraded."
    assert is_document_review("Summarize the file.", document)
    assert not is_document_review("Summarize the file and diagnose the root cause.", document)


def test_document_summary_does_not_display_redacted_commands_as_runnable():
    reply = final_answer(
        "Run `ops <PERSON>` and check `/health`.",
        document_review=True,
    )
    assert "<PERSON>" not in reply and "original file" in reply and "`/health`" in reply
