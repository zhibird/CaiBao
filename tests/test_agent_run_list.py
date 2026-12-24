"""Task history should cost one run query and one ordered step query per page."""

import json
from uuid import uuid4

from sqlalchemy import event

from app.api.deps import create_background_agent_service
from app.db.session import SessionLocal
from app.models.agent_run import AgentRun
from app.models.agent_step import AgentStep
from tests.auth_helpers import register_workspace_user


def test_history_batches_queries_and_preserves_details(client):
    team_id, user_id = register_workspace_user(client, prefix="batch", display_name="Owner")
    plan = json.dumps({
        "version": 1, "source": "api.update_plan", "revision": 2, "model_reported": True,
        "steps": [{"id": "a", "content": "核对交付内容", "status": "in_progress"}],
        "limited": False, "explanation": None,
    })
    with SessionLocal() as db:
        owner = {"team_id": team_id, "user_id": user_id}
        for i in range(20):
            run_id = str(uuid4())
            db.add(AgentRun(
                run_id=run_id, task=f"task {i}", status="completed", **owner,
                trigger_channel="companion", task_plan_json=plan if i % 2 else "{",
            ))
            db.flush()
            for step in (2, 1):
                db.add(AgentStep(
                    step_id=str(uuid4()), run_id=run_id, step_index=step, **owner,
                    step_type="plan", title=f"{i}.{step}", status="completed",
                ))
        db.commit()
        service = create_background_agent_service(db)
        selects = []

        def count(_conn, _cursor, statement, *_):
            if statement.lstrip().upper().startswith("SELECT"):
                selects.append(statement)

        connection = db.connection()
        event.listen(connection, "before_cursor_execute", count)
        try:
            history = service.list_runs(**owner, trigger_channel="companion", limit=20)
        finally:
            event.remove(connection, "before_cursor_execute", count)
        assert len(history) == 20
        assert len(selects) <= 3, f"20 runs used {len(selects)} SELECT statements"
        assert sum(item.task_plan is not None for item in history) == 10
        for item in history:
            assert item == service.get_run(run_id=item.run_id, **owner)
            assert [s.step_index for s in item.steps] == [1, 2]
            assert all(s.run_id == item.run_id for s in item.steps)
        assert service.list_runs(**owner, status="failed") == []
