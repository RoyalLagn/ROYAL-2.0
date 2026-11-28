export type OperatingExpense={id:string;vendor_id:string;category:string;description:string;amount:number;incurred_on:string;created_at?:string};
export const EXPENSE_CATEGORIES=['Travel','Food','Petrol','Hotel','Workers payments','Miscellaneous'];
export function validateExpense(input:Pick<OperatingExpense,'category'|'description'|'amount'|'incurred_on'>){
 if(!input.category.trim()||input.category.trim().length>80)return 'Enter a category (up to 80 characters).';
 if(input.description.length>500)return 'Keep the description within 500 characters.';
 if(!Number.isFinite(input.amount)||input.amount<=0||input.amount>=10000000000||Math.abs(input.amount*100-Math.round(input.amount*100))>.0001)return 'Enter a positive amount with at most two decimal places.';
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input.incurred_on)||!Number.isFinite(Date.parse(input.incurred_on))||new Date(input.incurred_on+'T00:00:00Z').toISOString().slice(0,10)!==input.incurred_on)return 'Choose a valid expense date.';
 return null;
}
export function expenseDraftId(){return globalThis.crypto?.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.floor(Math.random()*16);return(c==='x'?r:(r&3)|8).toString(16);});}
