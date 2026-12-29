"""Durable provider admission/spend ledger; no content, room rows or secrets.

Revision ID: 0009_provider_accounting
Revises: 0008_room_lifecycle_and_file_commit
"""
from alembic import op
import sqlalchemy as sa

revision = '0009_provider_accounting'
down_revision = '0008_room_lifecycle_and_file_commit'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('provider_accounting_state',
        sa.Column('id',sa.Integer(),primary_key=True),
        sa.Column('serial',sa.BigInteger(),nullable=False),sa.Column('last_epoch_ms',sa.BigInteger(),nullable=False),
        sa.Column('policy_key',sa.String(64)),sa.Column('currency',sa.String(3)),sa.CheckConstraint('id = 1',name='ck_provider_accounting_singleton'))
    op.create_table('provider_reservations',
        sa.Column('id',sa.String(32),primary_key=True),sa.Column('request_key',sa.String(64),nullable=False,unique=True),
        *(sa.Column(name,sa.String(64),nullable=False) for name in ('owner_key','scope_key','binding_key')),
        sa.Column('model_id',sa.String(120),nullable=False),sa.Column('model_revision',sa.String(96),nullable=False),
        sa.Column('source',sa.String(16),nullable=False),sa.Column('mode',sa.String(16),nullable=False),
        sa.Column('price_version',sa.String(96),nullable=False),sa.Column('currency',sa.String(3)),
        *(sa.Column(name,sa.Integer(),nullable=False) for name in ('max_input','max_output','max_image')),
        *(sa.Column(name,sa.BigInteger(),nullable=False) for name in ('input_rate','output_rate','image_rate','max_cost')),
        *(sa.Column(name,sa.Integer()) for name in ('actual_input','actual_output','actual_image')),
        sa.Column('actual_cost',sa.BigInteger()),sa.Column('state',sa.String(16),nullable=False),
        sa.Column('created_ms',sa.BigInteger(),nullable=False),sa.Column('expires_ms',sa.BigInteger(),nullable=False),
        sa.Column('dispatched_ms',sa.BigInteger()),sa.Column('completed_ms',sa.BigInteger()),
        sa.CheckConstraint("state IN ('reserved','dispatched','unknown','settled','void','max_charge')",name='ck_provider_reservation_state'),
        sa.CheckConstraint("mode IN ('hosted','same_host')",name='ck_provider_reservation_mode'),
        sa.CheckConstraint('max_cost >= 0 AND (actual_cost IS NULL OR (actual_cost >= 0 AND actual_cost <= max_cost))',name='ck_provider_reservation_cost'),
        sa.CheckConstraint('expires_ms > created_ms',name='ck_provider_reservation_expiry'))
    for name,columns in [('created',['created_ms']),('owner_created',['owner_key','created_ms']),('state',['state']),('completed',['completed_ms'])]:
        op.create_index('ix_provider_reservation_'+name,'provider_reservations',columns)


def downgrade():
    # A downgrade must never erase a nonempty accounting history, including
    # uncertain dispatched requests. Explicit operator reconciliation/archive
    # and a new reviewed migration are needed if this was ever enabled.
    if op.get_bind().execute(sa.text('SELECT COUNT(*) FROM provider_reservations')).scalar():
        raise RuntimeError('Provider accounting history prevents downgrade.')
    op.drop_table('provider_reservations')
    op.drop_table('provider_accounting_state')
