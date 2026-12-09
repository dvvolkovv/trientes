-- Слайс FD: коды аудита выдачи и отзыва признака эксперта.
ALTER TYPE "AdminAction" ADD VALUE 'GRANT_COMPANY_EXPERT';
ALTER TYPE "AdminAction" ADD VALUE 'REVOKE_COMPANY_EXPERT';
