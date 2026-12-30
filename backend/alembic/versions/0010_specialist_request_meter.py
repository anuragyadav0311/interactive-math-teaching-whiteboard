"""Separate content-free durable specialist request accounting.

Revision ID: 0010_specialist_request_meter
Revises: 0009_provider_accounting
"""
from alembic import op
import sqlalchemy as sa

revision='0010_specialist_request_meter'
down_revision='0009_provider_accounting'
branch_labels=None
depends_on=None

def upgrade():
    op.create_table('specialist_accounting_state',
        sa.Column('id',sa.Integer(),primary_key=True),sa.Column('serial',sa.BigInteger(),nullable=False),
        sa.Column('last_epoch_ms',sa.BigInteger(),nullable=False),sa.Column('policy_key',sa.String(64)),sa.Column('currency',sa.String(3)),
        sa.CheckConstraint('id = 1',name='ck_specialist_accounting_singleton'))
    op.create_table('specialist_request_reservations',
        sa.Column('id',sa.String(32),primary_key=True),sa.Column('request_key',sa.String(64),unique=True,nullable=False),
        *(sa.Column(n,sa.String(64),nullable=False) for n in ('owner_key','scope_key','binding_key')),
        sa.Column('price_version',sa.String(96),nullable=False),sa.Column('currency',sa.String(3),nullable=False),
        sa.Column('maximum_cost',sa.BigInteger(),nullable=False),sa.Column('billed_requests',sa.Integer()),
        sa.Column('actual_cost',sa.BigInteger()),sa.Column('invoice_evidence_sha256',sa.String(64),unique=True),
        sa.Column('state',sa.String(16),nullable=False),sa.Column('created_ms',sa.BigInteger(),nullable=False),sa.Column('expires_ms',sa.BigInteger(),nullable=False),
        sa.Column('dispatched_ms',sa.BigInteger()),sa.Column('completed_ms',sa.BigInteger()),
        sa.CheckConstraint("state IN ('reserved','dispatched','unknown','settled','void','max_charge')",name='ck_specialist_reservation_state'),
        sa.CheckConstraint("maximum_cost >= 0 AND (actual_cost IS NULL OR (actual_cost >= 0 AND actual_cost <= maximum_cost))",name='ck_specialist_reservation_cost'),
        sa.CheckConstraint("billed_requests IS NULL OR billed_requests IN (0,1)",name='ck_specialist_request_count'),
        sa.CheckConstraint("billed_requests IS NULL OR billed_requests != 0 OR actual_cost = 0",name='ck_specialist_zero_request_cost'),
        sa.CheckConstraint("state != 'settled' OR (billed_requests IS NOT NULL AND actual_cost IS NOT NULL AND invoice_evidence_sha256 IS NOT NULL)",name='ck_specialist_settlement_receipt'),
        sa.CheckConstraint('expires_ms > created_ms',name='ck_specialist_reservation_expiry'))
    for name,columns in [('created',['created_ms']),('owner_created',['owner_key','created_ms']),('state',['state']),('completed',['completed_ms'])]:
        op.create_index('ix_specialist_reservation_'+name,'specialist_request_reservations',columns)

def downgrade():
    # All rows, even void or an uncertain invoice, protect replay, rate
    # limits and spending. No destructive reset or guessed invoice release.
    if op.get_bind().execute(sa.text('SELECT COUNT(*) FROM specialist_request_reservations')).scalar():
        raise RuntimeError('Specialist accounting history prevents downgrade.')
    op.drop_table('specialist_request_reservations')
    op.drop_table('specialist_accounting_state')
