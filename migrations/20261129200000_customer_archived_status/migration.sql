-- Archived customers are hidden from staff lists; nothing is deleted.
ALTER TYPE "CustomerStatusType" ADD VALUE 'archived';
