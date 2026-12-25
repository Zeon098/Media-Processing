from alembic import context
from app.tasks import db
with db.connect() as c:
    context.configure(connection=c)
    with context.begin_transaction(): context.run_migrations()
