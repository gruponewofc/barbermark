// Os valores ficam iguais aos da versão 5 para manter compatíveis os leads já gravados.
// Só os rótulos mudaram, para as faixas não se sobreporem.
export const revenues = [
  { value: "5000", label: "até R$5.000" },
  { value: "10000", label: "de R$5.001 a R$10.000" },
  { value: "20000", label: "de R$10.001 a R$20.000" },
  { value: "30000", label: "de R$20.001 a R$30.000" },
  { value: "50000", label: "de R$30.001 a R$50.000" },
  { value: "50000+", label: "acima de R$50.000" },
] as const;
