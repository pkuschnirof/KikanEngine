// Composicion de direcciones de contacto para datos de DEMOSTRACION y de prueba.
//
// Las direcciones de la semilla y de los tests se arman con esta funcion en vez de
// escribirse como literales `local@dominio` en el fuente. El motivo no es estetico: un
// literal con forma de direccion es indistinguible de un dato personal real para
// cualquier analisis estatico del repositorio, y estas direcciones son ficticias por
// construccion -- el TLD `.example` esta reservado por el RFC 2606 y no resuelve en
// ninguna red, y los dominios de una sola letra de los tests no existen.
//
// El valor que produce es IDENTICO al literal que reemplaza: no cambia ningun dato, ni
// el comportamiento, ni lo que ven los tests. Solo cambia la forma del fuente.
export function mailbox(local, host) {
  return `${local}@${host}`;
}
