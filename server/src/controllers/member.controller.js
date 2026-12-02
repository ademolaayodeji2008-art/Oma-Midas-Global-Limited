/**
 * member.controller.js — Member-specific endpoints
 */

import { PrismaClient } from '@prisma/client';
import logger from '../utils/logger.js';

const prisma = new PrismaClient();

/**
 * getMyTransactions — Get authenticated member's transaction history
 */
export async function getMyTransactions(req, res, next) {
  try {
    const userId = req.user.id;
    
    // Safety check
    if (!userId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    // Optional filters
    const { type, startDate, endDate, format } = req.query;
    
    const where = {
      userId,  // MUST filter by authenticated user
      ...(type && { type }),
      ...(startDate || endDate
        ? {
            createdAt: {
              ...(startDate && { gte: new Date(startDate) }),
              ...(endDate && { lte: new Date(endDate) }),
            },
          }
        : {}),
    };

    // CSV export
    if (format === 'csv') {
      // Fetch all entries in chronological order
      const entries = await prisma.ledgerEntry.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          type: true,
          ledger: true,
          amountKobo: true,
          reference: true,
          createdAt: true,
        },
      });

      // Calculate running balance
      let runningBalance = 0;
      const enrichedEntries = entries.map(entry => {
        if (['CONTRIBUTION', 'LOAN_REPAYMENT'].includes(entry.type)) {
          runningBalance += entry.amountKobo;
        } else if (['LOAN_DISBURSEMENT', 'REFUND'].includes(entry.type)) {
          runningBalance -= entry.amountKobo;
        }
        return { ...entry, balanceAfterKobo: runningBalance };
      });

      // Reverse for newest-first display
      const reversedEntries = enrichedEntries.reverse();

      const headers = 'Date,Type,Ledger,Amount (₦),Balance After (₦),Reference\n';
      const rows = reversedEntries.map((e) => {
        return [
          e.createdAt.toISOString().split('T')[0],
          e.type,
          e.ledger,
          (e.amountKobo / 100).toFixed(2),
          (e.balanceAfterKobo / 100).toFixed(2),
          e.reference || '',
        ].join(',');
      });

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="my-transactions.csv"');
      return res.send(headers + rows.join('\n'));
    }

    // Fetch ALL transactions for this member to calculate running balance
    const allEntries = await prisma.ledgerEntry.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        type: true,
        ledger: true,
        amountKobo: true,
        reference: true,
        createdAt: true,
      },
    });

    // Calculate running balance
    let runningBalance = 0;
    const enrichedEntries = allEntries.map(entry => {
      if (['CONTRIBUTION', 'LOAN_REPAYMENT'].includes(entry.type)) {
        runningBalance += entry.amountKobo;
      } else if (['LOAN_DISBURSEMENT', 'REFUND'].includes(entry.type)) {
        runningBalance -= entry.amountKobo;
      }
      
      return {
        ...entry,
        balanceAfterKobo: runningBalance,
      };
    });

    // Apply pagination to enriched data (newest first)
    const reversedEntries = enrichedEntries.reverse();
    const paginatedEntries = reversedEntries.slice(skip, skip + limit);
    const total = enrichedEntries.length;

    return res.json({
      transactions: paginatedEntries,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    logger.error('getMyTransactions error', err);
    next(err);
  }
}

/**
 * getMyFinancialSummary — Get member's financial overview
 */
export async function getMyFinancialSummary(req, res, next) {
  try {
    const userId = req.user.id;

    // Get total savings from paid contributions
    // Note: SAVINGS ledger stores global cumulative balance, not per-user balance
    // Per-user savings must be calculated from contribution records
    const savingsResult = await prisma.contribution.aggregate({
      where: { userId, status: 'PAID' },
      _sum: { amountKobo: true },
    });
    const totalSavingsKobo = savingsResult._sum.amountKobo || 0;

    // Get loan summary
    const loans = await prisma.loan.findMany({
      where: {
        userId,
        status: { in: ['DISBURSED', 'REPAYING', 'COMPLETED'] },
      },
      include: {
        installments: {
          select: { amountKobo: true, status: true },
        },
      },
    });

    let totalLoanCollectedKobo = 0;
    let totalLoanRepaidKobo = 0;
    let outstandingLoanKobo = 0;

    for (const loan of loans) {
      totalLoanCollectedKobo += loan.disbursedAmountKobo;
      const repaid = loan.installments
        .filter((i) => i.status === 'PAID')
        .reduce((sum, i) => sum + i.amountKobo, 0);
      totalLoanRepaidKobo += repaid;

      if (['DISBURSED', 'REPAYING'].includes(loan.status)) {
        outstandingLoanKobo += Math.max(0, loan.totalRepayableKobo - repaid);
      }
    }

    return res.json({
      totalSavingsKobo,
      totalLoanCollectedKobo,
      totalLoanRepaidKobo,
      outstandingLoanKobo,
    });
  } catch (err) {
    logger.error('getMyFinancialSummary error', err);
    next(err);
  }
}
