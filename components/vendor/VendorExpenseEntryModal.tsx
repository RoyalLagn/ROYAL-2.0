import React, { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { X } from "lucide-react-native";
import { DateField } from "@/components/admin/crm/ui/DateField";
import { useAppTheme } from "@/components/ThemeProvider";
import { EXPENSE_CATEGORIES, expenseDraftId } from "@/lib/vendorExpenses";
import { VendorExpenseService } from "@/services/vendorExpenses";

export default function VendorExpenseEntryModal({ visible, vendorId, onClose, onSuccess }: { visible: boolean; vendorId: string; onClose: () => void; onSuccess: () => void }) {
  const { colorScheme } = useAppTheme();
  const dark = colorScheme === "dark";
  const today = new Date().toISOString().slice(0, 10);
  const [category, setCategory] = useState("Travel");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const color = dark ? "#F9FAFB" : "#1F191C";

  const close = () => { if (!saving) { setError(null); onClose(); } };
  const save = async () => {
    if (saving) return;
    setSaving(true); setError(null);
    try {
      await VendorExpenseService.save({ id: expenseDraftId(), vendor_id: vendorId, category, description, amount: Number(amount), incurred_on: date });
      setCategory("Travel"); setAmount(""); setDate(today); setDescription("");
      onSuccess(); onClose();
    } catch (cause) {
      setError(cause && typeof cause === "object" && "message" in cause ? String(cause.message) : "Expense could not be saved.");
    } finally { setSaving(false); }
  };

  return <Modal visible={visible} transparent animationType="fade" onRequestClose={close} accessibilityViewIsModal>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.backdrop}><View style={[styles.sheet, dark && styles.sheetDark]}>
      <View style={styles.header}><View><Text style={[styles.title, { color }]}>Add expense</Text><Text style={styles.subtitle}>Record a business cost for your reports.</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Close expense form" onPress={close} style={styles.close}><X size={20} color={color} /></Pressable></View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text style={[styles.label, { color }]}>Category</Text><View style={styles.chips}>{EXPENSE_CATEGORIES.map(item => <Pressable key={item} onPress={() => setCategory(item)} style={[styles.chip, item === category && styles.chipActive]}><Text style={[styles.chipText, item === category && styles.chipTextActive]}>{item}</Text></Pressable>)}</View>
        <TextInput accessibilityLabel="Expense category" value={category} onChangeText={setCategory} placeholder="Custom category" placeholderTextColor="#8D8188" style={[styles.input, { color }]} />
        <Text style={[styles.label, { color }]}>Amount (₹)</Text><TextInput accessibilityLabel="Expense amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#8D8188" style={[styles.input, { color }]} />
        <DateField label="Expense date" value={date} onChange={setDate} />
        <Text style={[styles.label, { color }]}>Description</Text><TextInput accessibilityLabel="Expense description" value={description} onChangeText={setDescription} multiline placeholder="What was this expense for?" placeholderTextColor="#8D8188" style={[styles.input, styles.textarea, { color }]} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()} style={[styles.save, saving && styles.disabled]}>{saving ? <ActivityIndicator color="#FFF" /> : <Text style={styles.saveText}>Save expense</Text>}</Pressable>
      </ScrollView>
    </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({backdrop:{flex:1,backgroundColor:"rgba(31,25,28,.55)",justifyContent:"center",padding:16},sheet:{width:"100%",maxWidth:560,maxHeight:"90%",alignSelf:"center",backgroundColor:"#FFF",borderRadius:18,overflow:"hidden"},sheetDark:{backgroundColor:"#201D26"},header:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",padding:16,borderBottomWidth:1,borderBottomColor:"#FBCFE8"},title:{fontSize:20,fontWeight:"800"},subtitle:{fontSize:12,color:"#787178",marginTop:2},close:{width:44,height:44,alignItems:"center",justifyContent:"center",borderRadius:12,backgroundColor:"#FDF2F8"},content:{padding:16,gap:10},label:{fontSize:12,fontWeight:"700"},chips:{flexDirection:"row",flexWrap:"wrap",gap:7},chip:{minHeight:40,justifyContent:"center",paddingHorizontal:11,borderRadius:999,borderWidth:1,borderColor:"#D8CDD3"},chipActive:{backgroundColor:"#C71654",borderColor:"#C71654"},chipText:{fontSize:12,fontWeight:"600",color:"#625768"},chipTextActive:{color:"#FFF"},input:{minHeight:48,borderWidth:1,borderColor:"#D8CDD3",borderRadius:12,paddingHorizontal:13,paddingVertical:11},textarea:{minHeight:82,textAlignVertical:"top"},error:{color:"#B42318",fontSize:12},save:{minHeight:48,alignItems:"center",justifyContent:"center",backgroundColor:"#C71654",borderRadius:12,marginTop:4},saveText:{color:"#FFF",fontSize:13,fontWeight:"800"},disabled:{opacity:.6}});
