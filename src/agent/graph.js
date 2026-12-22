// Grafo principal del chatbot (LangGraph).
//
//  START → prepare_input → load_memory → agent ⇄ tools ─────────────┐
//                                          │                         │ (preparar_pedido)
//                                          ▼                         ▼
//                                      guardrails ◄──────── present_confirmation
//                                          ▼
//                                   finalize_output ──(pedido por confirmar)──► await_confirmation ⏸ interrupt()
//                                          ▼                                         │ (siguiente mensaje)
//                                   compact_memory → END            confirmar ► register_order ► guardrails
//                                                                   cancelar/modificar/otro ► agent
import { END, START, StateGraph } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { AgentState } from './state.js';
import { buildTools } from './tools/index.js';
import {
  awaitConfirmation,
  compactMemory,
  createAgentNode,
  finalizeOutput,
  guardrails,
  loadMemory,
  prepareInput,
  presentConfirmation,
  registerOrder,
  routeAfterAgent,
  routeAfterOutput,
  routeAfterTools,
} from './nodes.js';
import { getCheckpointer, getStore } from './persistence/index.js';

/**
 * @param {{ checkpointer?: import('@langchain/langgraph-checkpoint').BaseCheckpointSaver, store?: import('@langchain/langgraph-checkpoint').BaseStore }} [deps]
 */
export function buildChatGraph({ checkpointer = getCheckpointer(), store = getStore() } = {}) {
  const tools = buildTools();
  return new StateGraph(AgentState)
    .addNode('prepare_input', prepareInput)
    .addNode('load_memory', loadMemory)
    .addNode('agent', createAgentNode(tools))
    .addNode('tools', new ToolNode(tools))
    .addNode('present_confirmation', presentConfirmation)
    .addNode('await_confirmation', awaitConfirmation, { ends: ['register_order', 'agent'] })
    .addNode('register_order', registerOrder, { ends: ['guardrails', 'agent'] })
    .addNode('guardrails', guardrails)
    .addNode('finalize_output', finalizeOutput)
    .addNode('compact_memory', compactMemory)
    .addEdge(START, 'prepare_input')
    .addEdge('prepare_input', 'load_memory')
    .addEdge('load_memory', 'agent')
    .addConditionalEdges('agent', routeAfterAgent, ['tools', 'guardrails'])
    .addConditionalEdges('tools', routeAfterTools, ['present_confirmation', 'agent'])
    .addEdge('present_confirmation', 'guardrails')
    .addEdge('guardrails', 'finalize_output')
    .addConditionalEdges('finalize_output', routeAfterOutput, ['await_confirmation', 'compact_memory'])
    .addEdge('compact_memory', END)
    .compile({ checkpointer, store, name: 'chatbot_ferreteria' });
}

let graph;
export function getChatGraph() {
  if (!graph) graph = buildChatGraph();
  return graph;
}
