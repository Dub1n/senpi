// Pytest plugin registered for one adapter invocation.
export const pytestPluginSource = `
import json
import os
import tempfile

class SenpiPytestReceipt:
    def __init__(self, receipt_path, run_id):
        self.receipt_path = receipt_path
        self.run_id = run_id
        self.reports = {}
        self.collection_errors = 0
        self.hook_errors = 0

    def pytest_runtest_logreport(self, report):
        if report.when not in ("setup", "call", "teardown"):
            self.hook_errors += 1
            return
        phases = self.reports.setdefault(report.nodeid, {})
        if report.when in phases:
            self.hook_errors += 1
        phases[report.when] = report.outcome
        if report.when in ("setup", "teardown") and report.failed:
            self.hook_errors += 1

    def pytest_collectreport(self, report):
        if report.failed:
            self.collection_errors += 1

    def pytest_sessionfinish(self, session, exitstatus):
        passed = failed = skipped = 0
        ambiguous = False
        for phases in self.reports.values():
            setup = phases.get("setup")
            call = phases.get("call")
            teardown = phases.get("teardown")
            if setup == "skipped":
                skipped += 1
            elif setup != "passed" or call is None:
                ambiguous = True
            elif teardown != "passed":
                ambiguous = True
            elif call == "passed":
                passed += 1
            elif call == "failed":
                failed += 1
            elif call == "skipped":
                skipped += 1
            else:
                ambiguous = True
        receipt = {
            "kind": "senpi-pytest-run",
            "version": 1,
            "runId": self.run_id,
            "complete": True,
            "exitStatus": int(exitstatus),
            "cases": passed + failed + skipped,
            "passed": passed,
            "failed": failed,
            "skipped": skipped,
            "collectionErrors": self.collection_errors,
            "hookErrors": self.hook_errors + (1 if ambiguous else 0),
        }
        fd, temporary = tempfile.mkstemp(prefix=".receipt-", dir=os.path.dirname(self.receipt_path))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump(receipt, stream, separators=(",", ":"))
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, self.receipt_path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)

def pytest_configure(config):
    plugin = SenpiPytestReceipt(os.environ["SENPI_PYTEST_RECEIPT"], os.environ["SENPI_PYTEST_RUN_ID"])
    config.pluginmanager.register(plugin, "senpi-receipt-" + plugin.run_id)
`;
