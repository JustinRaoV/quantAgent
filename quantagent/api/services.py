"""Each web application owns exactly one set of local data and research services."""

from contextlib import ExitStack, contextmanager
from typing import Literal

from .. import connections
from ..db import Database
from ..equity.service import Library
from ..screen_sync import Refresh
from ..session import SignIn
from ..trials import Trials
from ..universe import Universe
from ..worker import Worker

Preview = Literal["sample", "empty"]


class Services:
    def __init__(
        self, db: Database, worker: Worker | None, preview: Preview | None, container: bool
    ):
        self.db = db
        self.preview = preview
        self.signin = SignIn(db.folder, preview=preview is not None)
        self.container = container
        self.client_handoff = not (container or preview) and connections.supports_clients()
        self.worker = worker or Worker(db)
        self.universe = Universe(db.folder)
        self.sync = Refresh(self.universe, self.worker.provider)
        self.library = Library(db.folder)
        self.experiments = Trials(self.library)

    @contextmanager
    def running(self, *, start_worker: bool):
        with ExitStack() as stack:
            if start_worker:
                stack.callback(self.worker.close)
            stack.callback(self.sync.close)
            stack.callback(self.library.close)
            stack.callback(self.experiments.close)
            if start_worker:
                self.worker.start()
            yield
