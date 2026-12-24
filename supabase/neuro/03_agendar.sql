-- Liga a sincronização automática: a cada 15 minutos, em minutos sem outras tarefas do banco.
-- Se passar de 20 segundos, para sozinha e tenta na próxima, sem segurar o sistema da clínica.
select cron.schedule('cma360-sincronizar', '11,26,41,56 * * * *', $$set statement_timeout = '20s'; select public.cma360_sincronizar();$$);
